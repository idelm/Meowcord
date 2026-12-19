using System;
using System.IO;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Controls.ApplicationLifetimes;
using Avalonia.Markup.Xaml;

namespace Meowcord.Native;

internal static class Program
{
    [STAThread]
    public static int Main(string[] args)
    {
        // The package checks may run without a desktop, X server or microphone.
        if (args is ["--check-connector"])
        {
            var connector = Path.Combine(AppContext.BaseDirectory, "runtime", "cloudflared");
            return QuickTunnel.VerifyConnector(connector) && !QuickTunnel.VerifyConnector(Environment.ProcessPath!) ? 0 : 1;
        }
        if (args is ["--check"])
        {
            if (string.IsNullOrEmpty(Environment.GetEnvironmentVariable("MEOWCORD_DATA"))) return 2;
            try
            {
                using var host = new DesktopHost();
                host.Start();
                host.OwnerUrl();
                return 0;
            }
            catch (Exception ex) { Console.Error.WriteLine(ex.Message); return 1; }
        }
        return BuildAvaloniaApp().StartWithClassicDesktopLifetime(args, ShutdownMode.OnMainWindowClose);
    }

    public static AppBuilder BuildAvaloniaApp() =>
        AppBuilder.Configure<App>().UsePlatformDetect().WithInterFont();
}

public partial class App : Application
{
    internal static string VersionName => typeof(App).Assembly.GetName().Version!.ToString(3);

    public override void Initialize() => AvaloniaXamlLoader.Load(this);

    public override void OnFrameworkInitializationCompleted()
    {
        if (ApplicationLifetime is IClassicDesktopStyleApplicationLifetime desktop)
        {
            var shell = new Shell();
#if LINUX_SMOKE
            if (desktop.Args is ["--smoke"])
                shell.Opened += (_, _) => shell.RunLinuxSmoke();
#endif
            desktop.MainWindow = shell;
        }
        base.OnFrameworkInitializationCompleted();
    }
}
