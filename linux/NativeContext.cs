using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using SkiaSharp;
using Avalonia.Media.Imaging;
using Avalonia.Platform;

using Avalonia;
using Avalonia.Automation;
using Avalonia.Controls;
using Avalonia.Controls.Primitives;
using Avalonia.Layout;
using Avalonia.Input;
using Avalonia.Media;
using Avalonia.Threading;
using Avalonia.VisualTree;
using Avalonia.Platform.Storage;

namespace Meowcord.Native;

internal static class HostPaths
{
    internal static readonly string Folder = AppContext.BaseDirectory;
    internal static Uri? Validate(string value, out string origin)
    {
        origin = "";
        if (!Uri.TryCreate(value, UriKind.Absolute, out var u) || u.Scheme!="https" ||
            u.HostNameType!=UriHostNameType.Dns || u.UserInfo!="" || u.AbsolutePath!="/" ||
            u.Query!="" || u.Fragment!="" || !u.IsDefaultPort || !u.Host.Contains('.')) return null;
        origin = u.GetLeftPart(UriPartial.Authority);
        return u;
    }
}

internal static class Data
{
    public static string S(this JsonObject? obj, string key="id") => obj?[key]?.ToString() ?? "";
    public static bool Flag(this JsonObject? obj,string key) => obj?[key]?.ToString()=="true";
    public static IEnumerable<JsonObject> Rows(this JsonObject? obj,string key) => (obj?[key] as JsonArray)?.OfType<JsonObject>() ?? [];
    public static IEnumerable<string> Ids(this JsonObject? obj,string key="memberIds") => (obj?[key] as JsonArray)?.Select(x=>x?.ToString()??"") ?? [];
}

public sealed class NativeContext
{
    internal readonly Shell Shell;
    internal NativeContext(Shell shell,MeowClient client) { Shell=shell; Client=client; }
    public MeowClient Client {get;}
    public string Origin => Client.Origin.GetLeftPart(UriPartial.Authority);
    public JsonObject State {get;internal set;}=new();
    public JsonObject Me {get;internal set;}=new();
    public JsonObject? Server {get;internal set;}
    public JsonObject Channel {get;internal set;}=new();
    public IDictionary<string,JsonObject> Users {get;internal set;}=new Dictionary<string,JsonObject>();
    public bool ShowPreviews {get;set;}=true;
    public void Notify(string text) => Shell.Notify(text);
    public void Select(string channelId) => Shell.SelectRoom(channelId);
    public void SelectServer(string serverId) => Shell.SelectServer(serverId);
    public void Reply(string messageId) => Shell.Compose(messageId,false);
    public void Edit(string messageId) => Shell.Compose(messageId,true);
    public void Jump(string messageId) => Shell.Jump(messageId);
    public void Profile(string userId) => Panels.Profile(this,userId);
    public void PickEmoji(Action<string> picked) => Picker.Emoji(this,picked);
    public void Direct(string userId) => Shell.Act(async ()=>Select((await Client.SendAsync("dm",new {userId})).S()));
    public void SignOut() => Shell.SignOut();
    public void FavoriteGif(string url,string title) => Shell.Act(async ()=>{
        bool saved=!State.Rows("gifFavorites").Any(f=>f.S("url")==url);
        await Client.SendAsync("favoriteGif",new {url,title=title.Length==0?"GIF":title[..Math.Min(160,title.Length)],saved});
        Notify(saved?"Added to GIF favorites":"Removed from GIF favorites");
    });

    public static byte[] Resource(string path)
    {
        using var stream=typeof(NativeContext).Assembly.GetManifestResourceStream(path)
            ?? throw new FileNotFoundException("Missing bundled resource",path);
        using var buffer=new MemoryStream();
        stream.CopyTo(buffer);
        return buffer.ToArray();
    }

    public static Bitmap? Decode(byte[] bytes,int maxWidth=0)
    {
        using var data=SKData.CreateCopy(bytes);
        using var codec=SKCodec.Create(data);
        if(codec==null||codec.Info.Width<=0||codec.Info.Height<=0||
            (long)codec.Info.Width*codec.Info.Height>20000000) return null;
        using var bitmap=SKBitmap.Decode(codec,new SKImageInfo(codec.Info.Width,codec.Info.Height,SKColorType.Bgra8888,SKAlphaType.Premul));
        if(bitmap==null)return null;
        int width=maxWidth>0?Math.Min(bitmap.Width,maxWidth):bitmap.Width;
        int height=Math.Max(1,(int)Math.Round(bitmap.Height*width/(double)bitmap.Width));
        using var scaled=width==bitmap.Width?null:bitmap.Resize(new SKImageInfo(width,height,SKColorType.Bgra8888,SKAlphaType.Premul),SKFilterQuality.Medium);
        var b=scaled??bitmap;
        return new Bitmap(PixelFormat.Bgra8888,AlphaFormat.Premul,b.GetPixels(),
            new PixelSize(b.Width,b.Height),new Vector(96,96),b.RowBytes);
    }

    private static readonly HttpClient Gifs=new(new HttpClientHandler { AllowAutoRedirect=false,UseCookies=false }) {
        Timeout=TimeSpan.FromSeconds(16),MaxResponseContentBufferSize=12582912
    };
    public static async Task<byte[]> ReactionGifAsync(string url)
    {
        if(!Regex.IsMatch(url,@"\Ahttps://nekos\.best/api/v2/[a-z]+/[a-f0-9-]{36}\.gif\z"))throw new InvalidDataException();
        using var request=new HttpRequestMessage(HttpMethod.Get,url);
        request.Headers.UserAgent.ParseAdd($"Meowcord/{App.VersionName} (https://github.com/idelm/Meowcord)");
        using var response=await Gifs.SendAsync(request);
        response.EnsureSuccessStatusCode();
        if(response.Content.Headers.ContentType?.MediaType!="image/gif")throw new InvalidDataException();
        return await response.Content.ReadAsByteArrayAsync();
    }

    private readonly Dictionary<string,Task<Bitmap?>> portraits=new();
    private async Task<Bitmap?> Portrait(string url)
    {
        var bytes=await Client.GetFileAsync(url);
        return await Task.Run(()=>Decode(bytes,192));
    }
    public Control Avatar(JsonObject user,int size)
    {
        var box=new Border{Width=size,Height=size,CornerRadius=new(size*.5),Background=Shell.Paint("#645373"),
            Child=Shell.Label(user.S("name").Length>0?System.Globalization.StringInfo.GetNextTextElement(user.S("name")):"?",Math.Max(12,size*.39))};
        box.HorizontalAlignment=HorizontalAlignment.Center;
        ((TextBlock)box.Child).HorizontalAlignment=HorizontalAlignment.Center;
        string url=user.S("avatar");
        if(url=="/art/2.webp")url="/art/3.webp";
        if(!Regex.IsMatch(url,@"^/(art/([1-9]|1[0-6])\.webp|uploads/[a-f0-9]{48})$"))return box;
        async void Load()
        {
            try
            {
                if(!portraits.TryGetValue(url,out var task)){
                    if(portraits.Count>120)portraits.Clear();
                    portraits[url]=task=Portrait(url);
                }
                if(await task is Bitmap src){box.Background=new ImageBrush(src){Stretch=Stretch.UniformToFill};box.Child=null;}
            }
            catch { portraits.Remove(url); }
        }
        Load();
        return box;
    }
}
