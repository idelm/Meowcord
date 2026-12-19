using System;
using System.Collections.Concurrent;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.WebSockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Threading;
using System.Threading.Tasks;

namespace Meowcord.Native;

/// <summary>One server origin, one cookie jar, one reconnecting realtime connection.</summary>
public sealed class MeowClient : IDisposable
{
    public Uri Origin { get; }
    public event Action<string, JsonObject>? Received;
    public event Action<bool>? ConnectionChanged;
    public bool Connected => Volatile.Read(ref _connection) != null;

    private const int MaxPacket = 32 * 1024 * 1024;
    private const string Offline = "The connection was interrupted. Check your connection and try again.";
    private const string BadResponse = "The host did not return a valid Meowcord response.";
    private const string Unconfirmed = "Meowcord did not confirm this action. Check the chat before trying again.";
    private static readonly UTF8Encoding Utf8 = new(false, true);
    private readonly string _authority;
    private readonly string _sessionDirectory;
    private readonly CookieContainer _cookies = new();
    private readonly HttpClient _http;
    private readonly HttpMessageInvoker _wsInvoker;
    private readonly SemaphoreSlim _auth = new(1,1);
    private readonly CancellationTokenSource _lifetime = new();
    private readonly object _gate = new();
    private CancellationTokenSource? _runner;
    private Connection? _connection;
    private bool _remember;
    private bool _disposed;

    public MeowClient(Uri origin) : this(origin, Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData, Environment.SpecialFolderOption.DoNotVerify),
        "Meowcord", "Native", "Sessions")) { }

    internal MeowClient(Uri origin, string sessionDirectory)
    {
        if (!origin.IsAbsoluteUri || !string.IsNullOrEmpty(origin.UserInfo) ||
            origin.AbsolutePath != "/" || origin.Query.Length != 0 || origin.Fragment.Length != 0 ||
            origin.Port <= 0 || origin.Host.Length == 0 ||
            !(origin.Scheme == "https" || (origin.Scheme == "http" && origin.Host is "127.0.0.1" or "localhost")))
            throw new ArgumentException("Enter a server address such as https://chat.example.org.");
        Origin = origin;
        _sessionDirectory = sessionDirectory;
        _authority = origin.GetLeftPart(UriPartial.Authority);
        // Share the cookie container, disable redirects on BOTH upgrade and HTTP
        // requests and keep normal TLS certificate validation on every transport.
        SocketsHttpHandler handler() => new()
        {
            AllowAutoRedirect = false, CookieContainer = _cookies,
            ConnectTimeout = TimeSpan.FromSeconds(10),
            PooledConnectionLifetime = TimeSpan.FromMinutes(5)
        };
        var httpHandler = handler();
        httpHandler.AutomaticDecompression = DecompressionMethods.All;
        _http = new HttpClient(httpHandler) { BaseAddress = Origin, Timeout = Timeout.InfiniteTimeSpan };
        _http.DefaultRequestHeaders.Add("Origin", _authority);
        _wsInvoker = new HttpMessageInvoker(handler());
    }

    // Opt in explicitly. Bind each session to this scheme, host and port.
    // Use DPAPI on Windows or the desktop keyring on Linux. Never save passwords.
    private string CookieName => Origin.Scheme == "https" ? "__Host-meowcord" : "meowcord-local";
    private byte[] Entropy => SHA256.HashData(Utf8.GetBytes("Meowcord.Native|" + _authority));
    private string SessionPath => Path.Combine(_sessionDirectory, Convert.ToHexString(Entropy) + ".bin");

    public bool Remember()
    {
        var cookie = _cookies.GetCookies(Origin)[CookieName];
        if (cookie == null || cookie.Expired || !ValidCookie(cookie.Value)) return false;
        try
        {
            var path = SessionPath;
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
#if LINUX_CLIENT
            LinuxKeyring.Save(path, cookie.Value);
#else
            var plain = Utf8.GetBytes(cookie.Value);
            try { File.WriteAllBytes(path, ProtectedData.Protect(plain, Entropy, DataProtectionScope.CurrentUser)); }
            finally { CryptographicOperations.ZeroMemory(plain); }
#endif
            return _remember = true;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or CryptographicException)
        { return false; }
    }

    public bool Restore()
    {
        if (_cookies.GetCookies(Origin)[CookieName] != null) return false;
        try
        {
            var file = new FileInfo(SessionPath);
            if (!file.Exists || file.Length is < 1 or > 16384) return false;
#if LINUX_CLIENT
            var plain = LinuxKeyring.Read(file.FullName);
#else
            var plain = ProtectedData.Unprotect(File.ReadAllBytes(file.FullName), Entropy, DataProtectionScope.CurrentUser);
#endif
            try
            {
                string value = Utf8.GetString(plain);
                if (!ValidCookie(value)) return false;
                _cookies.Add(Origin, new Cookie(CookieName, value, "/") { Secure = Origin.Scheme == "https", HttpOnly = true });
                return _remember = true;
            }
            finally { CryptographicOperations.ZeroMemory(plain); }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or CryptographicException or ArgumentException)
        { return false; }
    }

    private static bool ValidCookie(string value)
    {
        if (value.Length != 43) return false;
        foreach (char c in value) if (!char.IsAsciiLetterOrDigit(c) && c != '_' && c != '-') return false;
        return true;
    }

    public void Forget()
    {
        _remember = false;
        try {
#if LINUX_CLIENT
            LinuxKeyring.Clear(SessionPath);
#else
            File.Delete(SessionPath);
#endif
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        { /* An expired or revoked session no longer permits access on the server. */ }
    }

    public Task<JsonObject> SessionAsync() => AccountAsync("session", null);

    public Task<JsonObject> AuthAsync(string action, object payload)
    {
        if (action is not ("login" or "logout" or "register" or "recover" or "password" or "revoke"))
            throw new ArgumentException("Unsupported account action.");
        return AccountAsync(action, payload ?? new { });
    }

    private async Task<JsonObject> AccountAsync(string action, object? payload)
    {
        // A password change revokes the old session before the server issues
        // the new cookie. Reconnect checks must wait for that exchange.
        await _auth.WaitAsync(_lifetime.Token).ConfigureAwait(false);
        try
        {
            using var content = payload == null ? null : new StringContent(JsonSerializer.Serialize(payload),Utf8,"application/json");
            var result = await JsonAsync("/api/auth/" + action, content, payload == null ? 12 : 35).ConfigureAwait(false);
            if (action == "logout")
            {
                Stop();
                Forget();
                var cookie = _cookies.GetCookies(Origin)[CookieName];
                if (cookie != null) cookie.Expired = true;
            }
            else if (_remember && result["account"] == null) Forget();
            else if (_remember && action is "password" or "recover" or "login" or "register") Remember();
            return result;
        }
        finally { _auth.Release(); }
    }

    public async Task<JsonObject> UploadAsync(string filePath)
    {
        try
        {
            using var file = new FileStream(filePath, FileMode.Open, FileAccess.Read, FileShare.Read, 81920, true);
            if (file.Length > 12 * 1024 * 1024) throw new InvalidOperationException("Each attachment must be 12 MiB or smaller.");
            using var form = new MultipartFormDataContent();
            form.Add(new StreamContent(file), "file", Path.GetFileName(filePath));
            return await JsonAsync("/api/upload", form, 120).ConfigureAwait(false);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        { throw new InvalidOperationException("Meowcord couldn’t open that file. Check that it is still available."); }
    }

    public Task<byte[]> GetFileAsync(string relativePath, int maxBytes = 16777216)
    {
        if (maxBytes < 1 || string.IsNullOrWhiteSpace(relativePath) || relativePath.StartsWith("//",StringComparison.Ordinal) ||
            relativePath.Contains('\\') || relativePath.Contains('#') || !Uri.TryCreate(relativePath,UriKind.Relative,out _) ||
            !Uri.TryCreate(Origin,relativePath,out var uri) || uri.GetLeftPart(UriPartial.Authority) != _authority)
            throw new ArgumentException("Choose a file from this Meowcord server.");
        return RequestAsync(uri.PathAndQuery, null, maxBytes, 60, _lifetime.Token);
    }

    private async Task<JsonObject> JsonAsync(string path, HttpContent? body, int timeout)
    {
        var data = await RequestAsync(path,body,65536,timeout,_lifetime.Token).ConfigureAwait(false);
        try { return CheckResult(JsonNode.Parse(data) as JsonObject); }
        catch (JsonException) { throw new InvalidOperationException(BadResponse); }
    }

    private static JsonObject CheckResult(JsonObject? result)
    {
        if (result == null) throw new InvalidOperationException(BadResponse);
        if (result["ok"] is JsonValue ok && ok.TryGetValue<bool>(out bool success) && !success)
            throw new InvalidOperationException(ErrorText(result, "Meowcord could not complete this action."));
        return result;
    }

    private static string ErrorText(JsonObject? result, string fallback) =>
        result?["error"] is JsonValue value && value.TryGetValue<string>(out var message) && message.Length is > 0 and <= 300
            ? message : fallback;

    private async Task<byte[]> RequestAsync(string path, HttpContent? body, int limit, int seconds, CancellationToken token)
    {
        using var timer = CancellationTokenSource.CreateLinkedTokenSource(token);
        timer.CancelAfter(TimeSpan.FromSeconds(seconds));
        if (!Uri.TryCreate(Origin, path, out var target) || target.GetLeftPart(UriPartial.Authority) != _authority)
            throw new InvalidOperationException("The requested address is outside this server.");
        using var request = new HttpRequestMessage(body == null ? HttpMethod.Get : HttpMethod.Post, target) { Content=body };
        try
        {
            using var response = await _http.SendAsync(request,HttpCompletionOption.ResponseHeadersRead,timer.Token).ConfigureAwait(false);
            bool error = !response.IsSuccessStatusCode;
            int max = error ? 65536 : limit;
            const string tooLarge = "This file is too large to open in Meowcord.";
            if (response.Content.Headers.ContentLength > max) throw new InvalidOperationException(error ? Offline : tooLarge);
            using var stream = await response.Content.ReadAsStreamAsync(timer.Token).ConfigureAwait(false);
            using var bytes = new MemoryStream();
            var buffer = new byte[Math.Min(max,65536)];
            int count;
            while ((count = await stream.ReadAsync(buffer.AsMemory(),timer.Token).ConfigureAwait(false)) != 0)
            {
                if (count > max - bytes.Length) throw new InvalidOperationException(error ? Offline : tooLarge);
                bytes.Write(buffer,0,count);
            }
            if (!error) return bytes.ToArray();
            string fallback = (int)response.StatusCode switch
            {
                401 => "Sign in required.", 403 => "You don’t have access to this item.",
                404 => "This item is no longer available.", 413 => "The file is too large.",
                429 => "Too many attempts. Please try again later.", _ => Offline
            };
            JsonObject? failure = null;
            try { failure = JsonNode.Parse(bytes.GetBuffer().AsSpan(0,(int)bytes.Length)) as JsonObject; }
            catch (JsonException) { }
            throw new InvalidOperationException(ErrorText(failure,fallback));
        }
        catch (Exception ex) when (ex is IOException or HttpRequestException or OperationCanceledException)
        { throw new InvalidOperationException(Offline); }
    }

    public Task StartAsync()
    {
        lock (_gate)
        {
            ObjectDisposedException.ThrowIf(_disposed, this);
            if (_runner == null)
            {
                var runner = _runner = CancellationTokenSource.CreateLinkedTokenSource(_lifetime.Token);
                _ = Task.Run(()=>RunAsync(runner));
            }
        }
        return Task.CompletedTask;
    }

    public Task<JsonObject> SendAsync(string name, object payload)
    {
        var connection = Volatile.Read(ref _connection);
        if (connection == null) throw new InvalidOperationException("Meowcord is reconnecting. Please try again shortly.");
        return connection.SendAsync(name,payload);
    }

    private void Notify(bool connected)
    {
        try { ConnectionChanged?.Invoke(connected); }
        catch (Exception) { /* View callbacks must not bring down the transport. */ }
    }

    private void Deliver(string name, JsonObject data)
    {
        try { Received?.Invoke(name,data); }
        catch (Exception) { /* A closed view may no longer have a dispatcher. */ }
    }

    private async Task RunAsync(CancellationTokenSource runner)
    {
        CancellationToken token = runner.Token;
        bool polling = false;
        int failures = 0;
        try
        {
            while (!token.IsCancellationRequested)
            {
                bool wasConnected;
                using (var link = new Connection(this,polling,token))
                {
                    try { await link.PumpAsync().ConfigureAwait(false); }
                    catch (Exception ex) when (ex is WebSocketException or OperationCanceledException or IOException or InvalidDataException
                        or HttpRequestException or InvalidOperationException or JsonException or FormatException or ArgumentException)
                    { /* Network transitions are retried below. Never replay outgoing actions. */ }
                    lock (_gate)
                    {
                        wasConnected = _connection == link;
                        if (wasConnected) _connection = null;
                    }
                    if (wasConnected) Notify(false);
                }
                if (token.IsCancellationRequested) break;
                // A failed upgrade can mean a proxy blocks WebSockets. Try plain
                // Engine.IO polling immediately; it uses the same session cookie.
                if (!polling && !wasConnected) { polling = true; continue; }
                try
                {
                    var session = await SessionAsync().ConfigureAwait(false);
                    if (session["account"] == null && session["ok"]?.GetValue<bool>() == true)
                    {
                        lock (_gate)
                        {
                            if (_runner != runner) break;
                            _runner = null;
                        }
                        Deliver("sessionExpired", new JsonObject());
                        break;
                    }
                }
                catch (InvalidOperationException) { /* Offline, keep the session for the next attempt. */ }
                failures = wasConnected ? 0 : Math.Min(5, failures+1);
                if (failures == 1) Notify(false);
                polling = !polling;
                int delay = Math.Min(15000, 500 << failures) + Random.Shared.Next(350);
                await Task.Delay(delay,token).ConfigureAwait(false);
            }
        }
        catch (OperationCanceledException) when (token.IsCancellationRequested) { }
        finally
        {
            lock (_gate) { if (_runner == runner) _runner = null; }
            runner.Dispose();
        }
    }

    private void Stop()
    {
        lock (_gate)
        {
            _runner?.Cancel();
            _runner = null;
            _connection = null;
        }
    }

    public void Dispose()
    {
        lock (_gate)
        {
            if (_disposed) return;
            _disposed = true;
            Stop();
        }
        _lifetime.Cancel();
        _http.Dispose();
        _wsInvoker.Dispose();
    }

    // Only the default Socket.IO namespace and text JSON events are used by
    // Meowcord. Binary attachments use authenticated HTTP, never socket frames.
    private sealed class Connection : IDisposable
    {
        private readonly MeowClient _client;
        private readonly ClientWebSocket? _socket;
        private readonly CancellationTokenSource _stop;
        private readonly CancellationToken _token;
        private readonly SemaphoreSlim _writes = new(1,1);
        private readonly ConcurrentDictionary<int, TaskCompletionSource<JsonObject>> _waiting = new();
        private int _nextId;
        private string? _sid;
        private bool _connected;
        private int _idleSeconds = 60;
        private const string PollUrl = "/socket.io/?EIO=4&transport=polling";

        public Connection(MeowClient client, bool polling, CancellationToken token)
        {
            _client = client;
            _stop = CancellationTokenSource.CreateLinkedTokenSource(token);
            _token = _stop.Token;
            if (!polling) _socket = new ClientWebSocket();
        }

        public async Task PumpAsync()
        {
            if (_socket != null)
            {
                var target = new UriBuilder(_client.Origin)
                {
                    Scheme = _client.Origin.Scheme == "https" ? "wss" : "ws",
                    Path = "/socket.io/", Query = "EIO=4&transport=websocket"
                };
                _socket.Options.SetRequestHeader("Origin",_client._authority);
                using var connect = CancellationTokenSource.CreateLinkedTokenSource(_token);
                connect.CancelAfter(TimeSpan.FromSeconds(10));
                await _socket.ConnectAsync(target.Uri, _client._wsInvoker, connect.Token).ConfigureAwait(false);
            }

            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(_token);
            timeout.CancelAfter(TimeSpan.FromSeconds(12));
            while (!_token.IsCancellationRequested)
            {
                string packets;
                if (_socket != null) packets = await ReadAsync(timeout.Token).ConfigureAwait(false);
                else
                {
                    var path = PollUrl + (_sid == null ? "" : "&sid=" + _sid) + "&t=" + Guid.NewGuid().ToString("N");
                    var bytes = await _client.RequestAsync(path,null,MaxPacket,_idleSeconds,timeout.Token).ConfigureAwait(false);
                    packets = Utf8.GetString(bytes);
                }
                foreach (var frame in packets.Split('\u001e'))
                {
                    if (frame.StartsWith('0') && _sid == null)
                    {
                        var handshake = JsonNode.Parse(frame[1..]) as JsonObject ?? throw new InvalidDataException();
                        var sid = handshake["sid"]?.GetValue<string>();
                        if (string.IsNullOrEmpty(sid) || sid.Length > 128) throw new InvalidDataException();
                        _sid = Uri.EscapeDataString(sid);
                        long heartbeat = handshake["pingInterval"]?.GetValue<int>() ?? 25000;
                        heartbeat += handshake["pingTimeout"]?.GetValue<int>() ?? 20000;
                        _idleSeconds = (int)Math.Clamp(heartbeat/1000+5,10,120);
                        await WriteAsync("40{\"voiceUpdates\":true}",timeout.Token).ConfigureAwait(false);
                    }
                    else if (frame.StartsWith('2'))
                        await WriteAsync("3"+frame[1..],timeout.Token).ConfigureAwait(false);
                    else if (frame.StartsWith("40",StringComparison.Ordinal) && _sid != null && !_connected)
                    {
                        lock (_client._gate)
                        {
                            _token.ThrowIfCancellationRequested();
                            _client._connection = this;
                            _connected = true;
                        }
                        _client.Notify(true);
                    }
                    else if (frame.StartsWith("42",StringComparison.Ordinal) && _connected)
                        Event(frame);
                    else if (frame.StartsWith("43",StringComparison.Ordinal) && _connected)
                        Ack(frame);
                    else if (frame != "6") return;
                    if (_connected) timeout.CancelAfter(TimeSpan.FromSeconds(_idleSeconds));
                }
            }
        }

        private async Task<string> ReadAsync(CancellationToken token)
        {
            var buffer = new byte[16384];
            using var stream = new MemoryStream();
            WebSocketReceiveResult part;
            do
            {
                part = await _socket!.ReceiveAsync(new ArraySegment<byte>(buffer),token).ConfigureAwait(false);
                if (part.MessageType != WebSocketMessageType.Text || stream.Length + part.Count > MaxPacket)
                    throw new InvalidDataException();
                stream.Write(buffer,0,part.Count);
            } while (!part.EndOfMessage);
            return Utf8.GetString(stream.GetBuffer(),0,(int)stream.Length);
        }

        private void Event(string frame)
        {
            if (JsonNode.Parse(frame[2..]) is not JsonArray list || list.Count != 2) return;
            var name = list[0]?.GetValue<string>();
            var value = list[1];
            if (name is null || value is null || _token.IsCancellationRequested) return;
            list.RemoveAt(1);
            if (name == "voiceUpdates" && value is JsonArray)
                _client.Deliver(name,new JsonObject { ["voice"] = value });
            else if (name is "state" or "typing" or "signal" && value is JsonObject obj)
                _client.Deliver(name,obj);
        }

        private void Ack(string frame)
        {
            var start = frame.IndexOf('[',2);
            if (start < 3 || !int.TryParse(frame.AsSpan(2,start-2),NumberStyles.None,CultureInfo.InvariantCulture,out int id)) return;
            if (JsonNode.Parse(frame[start..]) is JsonArray {Count:>0} items &&
                items[0] is JsonObject result && _waiting.TryRemove(id,out var pending))
            {
                items.RemoveAt(0);
                pending.TrySetResult(result);
            }
        }

        public async Task<JsonObject> SendAsync(string name, object payload)
        {
            int id = Interlocked.Increment(ref _nextId);
            var frame = "42" + id.ToString(CultureInfo.InvariantCulture) + JsonSerializer.Serialize(new object[]{name,payload});
            if (Utf8.GetByteCount(frame) > 65535)
                throw new InvalidOperationException("This message is too large. Send a smaller message.");
            var pending = new TaskCompletionSource<JsonObject>(TaskCreationOptions.RunContinuationsAsynchronously);
            _waiting[id] = pending;
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(_token);
            deadline.CancelAfter(TimeSpan.FromSeconds(15));
            try
            {
                await WriteAsync(frame,deadline.Token).ConfigureAwait(false);
                var result = await pending.Task.WaitAsync(deadline.Token).ConfigureAwait(false);
                return CheckResult(result);
            }
            catch (Exception ex) when (ex is OperationCanceledException or WebSocketException or ObjectDisposedException)
            { throw new InvalidOperationException(Unconfirmed); }
            finally { _waiting.TryRemove(id,out _); }
        }

        private async Task WriteAsync(string packet,CancellationToken token)
        {
            await _writes.WaitAsync(token).ConfigureAwait(false);
            try
            {
                if (_socket != null)
                    await _socket.SendAsync(new ArraySegment<byte>(Utf8.GetBytes(packet)),WebSocketMessageType.Text,true,token).ConfigureAwait(false);
                else
                {
                    using var body = new StringContent(packet,Utf8,"text/plain");
                    await _client.RequestAsync(PollUrl+"&sid="+_sid,body,2048,12,token).ConfigureAwait(false);
                }
            }
            finally { _writes.Release(); }
        }

        public void Dispose()
        {
            _stop.Cancel();
            _socket?.Dispose();
            _stop.Dispose();
        }
    }
}
