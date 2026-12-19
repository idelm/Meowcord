#if LINUX_SMOKE
using System;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Media.Imaging;
using Avalonia.VisualTree;

namespace Meowcord.Native;

// Explicit test builds only. Exercise the same UI, protocol, local node host
// and image decoder as a release, with a fresh isolated account and no devices.
public partial class Shell
{
    internal async void RunLinuxSmoke()
    {
        int result = 1;
        try
        {
            string dir = Directory.CreateTempSubdirectory("meowcord-test-").FullName;
            Environment.SetEnvironmentVariable("MEOWCORD_DATA", dir);
            async Task Until(string name, Func<bool> condition)
            {
                for (int n = 0; n < 200 && !condition(); n++) await Task.Delay(75);
                if (!condition()) throw new Exception(name);
                Console.WriteLine("PASS " + name);
            }
            async Task Shot(string name)
            {
                await Task.Delay(350);
                var path = Environment.GetEnvironmentVariable("MEOWCORD_TEST_SHOTS");
                if (path!=null)
                {
                    using var image = new RenderTargetBitmap(new PixelSize((int)Bounds.Width, (int)Bounds.Height));
                    image.Render(this);
                    image.Save(Path.Combine(path, name + ".png"));
                }
                Console.WriteLine("PASS " + name);
            }
            await Shot("start");
            if (!DesktopHost.Installed || !QuickTunnel.Installed || !QuickTunnel.VerifyConnector(Path.Combine(HostPaths.Folder, "runtime", "cloudflared")))
                throw new Exception("Missing Linux host or connector");
            await StartHost(false);
            if (setup == "" || ctx == null) throw new Exception("Local host setup");
            var secret = Guid.NewGuid().ToString("N");
            await ctx.Client.AuthAsync("register", new { username="testcat", name="Mochi", password=secret, setupKey=setup });
            setup="";
            StartChat();
            await Until("owner, general and lounge",()=>ctx.Me.S()!="" && room!="" && ctx.State.Rows("channels").Any(c=>c.S("type")=="voice"));
            Draft.Text="Hello from Linux! 🐾";
            await Send();
            await Until("text received",()=>ctx.State.Rows("messages").Any(m=>m.S("text").Contains("Linux")));
            await Send("meow:hello");
            await Until("GIF upload",()=>ctx.State.Rows("messages").Any(m=>m.Rows("attachments").Any()));
            await Until("message controls",()=>rows.Count>=2);
            var hello = ctx.State.Rows("messages").First(m=>m.S("text").Contains("Linux")).S();
            var gif = ctx.State.Rows("messages").SelectMany(m=>m.Rows("attachments")).First().S("url");
            await ctx.Client.SendAsync("favoriteGif",new{url=gif,title="Hello",saved=true});
            await Until("private GIF favorite",()=>ctx.State.Rows("gifFavorites").Any(f=>f.S("url")==gif));
            using var guest = new MeowClient(ctx.Client.Origin);
            await guest.AuthAsync("register", new { username="testguest", name="Clover",
                password=Guid.NewGuid().ToString("N"),accountInvite=ctx.State.S("accountInvite") });
            var ready = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            guest.Received+=(eventName,payload)=>{
                if(eventName=="state")ready.TrySetResult(!payload.Rows("servers").Any());
            };
            await guest.StartAsync();
            if (!await ready.Task.WaitAsync(TimeSpan.FromSeconds(15))) throw new Exception("Account-only invite joined a server");
            Console.WriteLine("PASS account-only signup");
            await ctx.Client.SendAsync("friend",new{action="request",username="testguest"});
            await guest.SendAsync("friend",new{action="accept",userId=ctx.Me.S()});
            await Until("friendship",()=>ctx.State.Rows("relationships").Any(r=>r.S("status")=="friend"));
            await guest.SendAsync("join",new{invite=ctx.Server.S("invite")});
            await guest.SendAsync("react",new{id=hello,emoji="🐈"});
            await guest.SendAsync("send",new{channelId=room,text="It works! 🐱"});
            await Until("second client message and reaction",()=>ctx.State.Rows("messages").Any(m=>m.S("text").Contains("works")) &&
                ById("messages",hello)?["reactions"]?["🐈"]!=null);
            await Shot("chat");
            Panels.ServerSettings(ctx);
            await Until("server settings",()=>TopSheet!=null);
            await Shot("server");
            CloseAllSheets();
            Picker.Emoji(ctx,Insert);
            await Until("emoji",()=>TopSheet!=null);
            await Shot("emoji-picker");
            CloseAllSheets();
            _=Panels.Poll(ctx,null);
            await Until("poll",()=>TopSheet!=null);
            CloseAllSheets();
            var voice = ctx.State.Rows("channels").First(c=>c.S("type")=="voice").S();
            await calls!.JoinAsync(voice);
            await Until("muted voice join",()=>calls.ChannelId==voice && ctx.State.Rows("voice").Any(p=>p.Flag("muted")));
            await Shot("voice");
            VoiceSettings();
            await Until("devices",()=>TopSheet!=null);
            await Shot("devices");
            CloseAllSheets();
            calls.Leave();
            await Until("voice leave",()=>!ctx.State.Rows("voice").Any());
            SelectServer("");
            Panels.Friends(ctx);
            await Until("friends",()=>TopSheet!=null);
            CloseAllSheets();
            await guest.AuthAsync("logout",new{});
            await ctx.Client.AuthAsync("logout",new{});
            Console.WriteLine("PASS sign out");
            result = 0;
        }
        catch (Exception e) { Console.Error.WriteLine(e); }
        finally { Disconnect(); host?.Dispose(); host=null; Environment.Exit(result); }
    }
}
#endif
