using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;

namespace Meowcord.Native;

public sealed partial class Calls
{
    private volatile CaptureSession? cameraSource, screenSource;
    private bool requestingCamera, requestingScreen;
    private sealed record Frame(int Session, string Join, int Width, int Height, byte[] Pixels);
    private readonly ConcurrentDictionary<(string Id,bool Screen),Frame> pendingVideo = new();
    private readonly Dictionary<(string Id,bool Screen),WriteableBitmap> pictures = new();
    private readonly DispatcherTimer renderTimer = new(DispatcherPriority.Background) { Interval = TimeSpan.FromMilliseconds(40) };

    private async Task ToggleVideo(bool screen)
    {
        if (ChannelId=="" || disposed) return;
        if ((screen?screenSource:cameraSource)!=null) { StopVideo(screen); return; }
        if (screen?requestingScreen:requestingCamera) return;
        int current=session;
        if(screen)requestingScreen=true; else requestingCamera=true;
        Update();
        try {
            var sources=await CaptureSession.SourcesAsync(screen);
            if(current!=session || disposed)return;
            if(!screen) {
                var camera=settings.Camera==""?sources.FirstOrDefault():sources.FirstOrDefault(c=>c.Id==settings.Camera);
                if(camera==null){ctx.Notify("Camera unavailable. Choose a camera in Voice & video.");return;}
                StartVideo(camera);
                return;
            }
            if(sources.Length==0){ctx.Notify("No displays are available to share."); return;}
            var options=new System.Windows.Controls.StackPanel{Margin=new Thickness(22,12,22,21)};
            var sheet=ctx.Shell.OpenSheet("Share your screen",options,470);
            Text(options,"Everyone in the call will see the entire display you choose, including notifications. Computer audio stays private.");
            foreach (var source in sources) {
                var button=ActionRow(options,"Share "+source.Name,()=>{
                    sheet.Close();
                    if(session==current && screenSource==null && !disposed)StartVideo(source);
                });
                button.ToolTip=source.Name;
            }
            ActionRow(options,"Cancel",sheet.Close);
            await sheet.Completion;
        } catch { if(session==current)ctx.Notify(screen?"Cannot access your displays.":"Cannot access your camera. Check Windows permissions."); }
        finally {
            if(session==current) {
                if(screen)requestingScreen=false;else requestingCamera=false;
                Update();
            }
        }
    }

    private void StartVideo(CaptureSource source)
    {
        bool screen=source.IsScreen;
        int current=session;
        string me=ctx.Me.S(), join=joinId;
        var encoder=new CodecEncoder();
        CaptureSession? capture=null;
        bool Active()=>!disposed && current==session && capture!=null && capture==(screen?screenSource:cameraSource);
        capture=new CaptureSession(source,(width,height,bytes)=>{
            if(!Active())return;
            // Camera and monitor buffers are borrowed. Copy just the local
            // preview, and encode once for all connected peers off the UI thread.
            ReceiveVideo(current,me,join,screen,(byte[])bytes.Clone(),width,height);
            var peersNow=active;
            if(!peersNow.Any(p=>p.Connected))return;
            var compressed=encoder.Encode(bytes,width,height);
            foreach(var peer in peersNow)if(Active())peer.SendVideo(screen,compressed);
        },message=>Post(()=>{
            if(!Active())return;
            StopVideo(screen);
            ctx.Notify(message);
        }));
        _=capture.Completion.ContinueWith(_=>encoder.Dispose(),TaskScheduler.Default);
        if(screen)screenSource=capture;else cameraSource=capture;
        collapsed=false;
        Announce();
    }

    private void StopVideo(bool screen)
    {
        var capture=screen?screenSource:cameraSource;
        if(capture==null)return;
        if(screen)screenSource=null;else cameraSource=null;
        capture.Dispose();
        ClearPicture((ctx.Me.S(),screen));
        Announce();
    }

    private void StopAllVideo()
    {
        cameraSource?.Dispose();
        screenSource?.Dispose();
        cameraSource=screenSource=null;
        requestingCamera=requestingScreen=false;
        renderTimer.Stop();
        pendingVideo.Clear();
        pictures.Clear();
        CloseViewer();
        tiles.Clear();
        gallery.Children.Clear();
        collapsed=null;
        restricted.Clear();
    }

    private void ClearPicture((string Id,bool Screen) key)
    {
        pendingVideo.TryRemove(key,out _);
        pictures.Remove(key);
        if(tiles.TryGetValue(key,out var tile))tile.Photo.Source=null;
        if(watching==key)CloseViewer();
    }

    private void ClearVideo(string id)
    {
        ClearPicture((id,false));
        ClearPicture((id,true));
    }

    private void ReceiveVideo(int current,string id,string join,bool screen,byte[] bytes,int width,int height)
    {
        // A slow renderer keeps only the newest decoded frame per track.
        if(!disposed && current==session)
            pendingVideo[(id,screen)]=new Frame(current,join,width,height,bytes);
    }

    private void RenderVideo()
    {
        foreach(var key in pendingVideo.Keys) {
            if(!pendingVideo.TryRemove(key,out var frame) || frame.Session!=session ||
                !tiles.TryGetValue(key,out var tile) || !tile.HasVideo) continue;
            if(key.Id==ctx.Me.S() ? joinId!=frame.Join :
                !peers.TryGetValue(key.Id,out var peer) || peer.JoinId!=frame.Join)continue;
            int w=frame.Width,h=frame.Height;
            if(w<=0||h<=0||(long)w*h*4!=frame.Pixels.Length)continue;
            if(!pictures.TryGetValue(key,out var image) || image.PixelWidth!=w || image.PixelHeight!=h)
                pictures[key]=image=new WriteableBitmap(w,h,96,96,PixelFormats.Bgr32,null);
            image.WritePixels(new Int32Rect(0,0,w,h),frame.Pixels,w*4,0);
            tile.Photo.Source=image;
            if(watching==key && bigPicture!=null)bigPicture.Source=image;
        }
    }
}
