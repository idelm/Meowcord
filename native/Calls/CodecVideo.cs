using System;
using System.Buffers.Binary;
using System.Threading.Channels;
using System.Threading.Tasks;
using SIPSorceryMedia.Abstractions;
using Vpx.Net;

namespace Meowcord.Native;

// One encoder per capture, shared by the participants in that call.
internal sealed class CodecEncoder : IDisposable
{
    private readonly VP8Codec codec = new() { KeyframeIntervalFrames = 12 };
    private byte[] padding = [];
    private int lastWidth, lastHeight;

    internal byte[] Encode(byte[] bgra, int width, int height)
    {
        if (width <= 0 || height <= 0 || bgra.Length != checked(width * height * 4))
            throw new ArgumentException("Expected a packed BGRA image.", nameof(bgra));

        // The encoder takes whole 16x16 blocks. VP8 stores the visible dimensions
        // separately, so e.g. a 640x360 share doesn't need to be stretched or cut.
        int blockWidth = (width + 15) & ~15, blockHeight = (height + 15) & ~15;
        if (width != lastWidth || height != lastHeight)
        {
            codec.ForceKeyFrame();
            lastWidth = width;
            lastHeight = height;
            padding = width == blockWidth && height == blockHeight ? [] : new byte[blockWidth * blockHeight * 4];
        }
        if (padding.Length > 0)
        {
            for (int row = 0; row < height; ++row)
                Buffer.BlockCopy(bgra, row * width * 4, padding, row * blockWidth * 4, width * 4);
            bgra = padding;
        }
        var frame = codec.EncodeVideo(blockWidth, blockHeight, bgra, VideoPixelFormatsEnum.Bgra, VideoCodecsEnum.VP8);
        if (padding.Length > 0 && (frame[0] & 1) == 0)
        {
            BinaryPrimitives.WriteUInt16LittleEndian(frame.AsSpan(6), (ushort)((width + 1) & ~1));
            BinaryPrimitives.WriteUInt16LittleEndian(frame.AsSpan(8), (ushort)((height + 1) & ~1));
        }
        return frame;
    }

    public void Dispose() => codec.Dispose();
}

// Decoding must never hold up audio or ICE on the shared network callback.
// Bound the backlog and request a new keyframe if we lose a reference frame.
internal sealed class CodecDecoder : IDisposable
{
    private readonly Channel<byte[]> input = Channel.CreateBounded<byte[]>(3);
    private volatile bool stopped;

    internal CodecDecoder(Action<byte[], int, int> display, Action requestKey)
    {
        _ = Task.Run(async () =>
        {
            using var codec = new VP8Codec();
            bool ready = false;
            long retry = 0;
            await foreach (var frame in input.Reader.ReadAllAsync())
            {
                if (stopped) return;
                try
                {
                    if (frame.Length == 0 || (frame[0] & 1) == 0) ready = IsValidKeyframe(frame);
                    if (ready)
                    {
                        ready = false;
                        foreach (var sample in codec.DecodeVideo(frame, VideoPixelFormatsEnum.Bgr, VideoCodecsEnum.VP8))
                        {
                            int w = (int)sample.Width, h = (int)sample.Height;
                            if (stopped) return;
                            display(ToBgra(sample.Sample, w, h), w, h);
                            ready = true;
                        }
                    }
                }
                catch (Exception) { ready = false; }
                if (!ready && Environment.TickCount64 >= retry)
                {
                    retry = Environment.TickCount64 + 1000;
                    requestKey();
                }
            }
        });
    }

    internal void Receive(byte[] frame)
    {
        if (input.Writer.TryWrite(frame)) return;
        while (input.Reader.TryRead(out _)) { }
        input.Writer.TryWrite(Array.Empty<byte>());
        input.Writer.TryWrite(frame);
    }

    private static bool IsValidKeyframe(byte[] frame)
    {
        if (frame.Length < 10 || frame[3] != 0x9d || frame[4] != 1 || frame[5] != 0x2a) return false;
        int w = BinaryPrimitives.ReadUInt16LittleEndian(frame.AsSpan(6)) & 0x3fff;
        int h = BinaryPrimitives.ReadUInt16LittleEndian(frame.AsSpan(8)) & 0x3fff;
        return w is > 0 and <= 2048 && h is > 0 and <= 2048 && w * h <= 2048 * 1152;
    }

    private static byte[] ToBgra(byte[] bgr, int width, int height)
    {
        // This decoder emits DWORD-aligned BGR24 scan lines.
        var result = new byte[width * height * 4];
        int stride = (width * 3 + 3) & ~3;
        for (int y = 0, p = 0; y < height; ++y)
        {
            int source = stride * y;
            for (int x = 0; x < width; ++x)
            {
                result[p++] = bgr[source++];
                result[p++] = bgr[source++];
                result[p++] = bgr[source++];
                result[p++] = 255;
            }
        }
        return result;
    }

    public void Dispose()
    {
        stopped = true;
        input.Writer.TryComplete();
    }
}
