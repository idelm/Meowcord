using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Layout;
using Avalonia.Media;
using Avalonia.Media.Imaging;
using Avalonia.Threading;
using Avalonia.Platform;
using System.Runtime.InteropServices;

namespace Meowcord.Native;

public sealed partial class Calls
{
    private volatile CaptureSession? cameraSource, screenSource;
    private bool requestingCamera, requestingScreen;
    private sealed record Frame(int Session, string Join, int Width, int Height, byte[] Pixels);
    private readonly ConcurrentDictionary<(string Id,bool Screen),Frame> pendingVideo = new();
    private readonly Dictionary<(string Id,bool Screen),WriteableBitmap> pictures = new();
    private readonly DispatcherTimer renderTimer = new() { Interval = TimeSpan.FromMilliseconds(40) };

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
            var options=new StackPanel{Margin=new Thickness(22,12,22,21)};
            var sheet=ctx.Shell.OpenSheet("Share your screen",options,470);
            Text(options,"Everyone in this call will see the screen or window you select. A full display includes notifications. Computer audio stays private.");
            foreach (var source in sources) {
                var button=ActionRow(options,"Share "+source.Name,()=>{
                    sheet.Close();
                    if(session==current && screenSource==null && !disposed)StartVideo(source);
                });
                ToolTip.SetTip(button, source.Name);
            }
            ActionRow(options,"Cancel",sheet.Close);
            await sheet.Completion;
        } catch { if(session==current)ctx.Notify(screen?"Cannot access your displays.":"Cannot access your camera. Check app permissions."); }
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
        foreach(var image in pictures.Values)image.Dispose();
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
        if(pictures.Remove(key,out var old))old.Dispose();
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
            if(!pictures.TryGetValue(key,out var image) || image.PixelSize.Width!=w || image.PixelSize.Height!=h)
            {
                image?.Dispose();
                pictures[key]=image=new WriteableBitmap(new PixelSize(w,h),new Vector(96,96),PixelFormat.Bgra8888,AlphaFormat.Opaque);
            }
            using(var buffer=image.Lock())
            {
                if(buffer.RowBytes==w*4)Marshal.Copy(frame.Pixels,0,buffer.Address,frame.Pixels.Length);
                else for(int y=0;y<h;y++)Marshal.Copy(frame.Pixels,y*w*4,buffer.Address+y*buffer.RowBytes,w*4);
            }
            tile.Photo.Source=image;
            tile.Photo.InvalidateVisual();
            if(watching==key && bigPicture!=null)
            {
                bigPicture.Source=image;
                bigPicture.InvalidateVisual();
            }
        }
    }
}
