using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("ฟังให้หน่อย · Read to Me")]
[assembly: AssemblyProduct("Read to Me")]
[assembly: AssemblyDescription("อ่านข้อความภาษาไทยจากรูปหรือข้อความ")]
[assembly: AssemblyVersion("1.1.0.0")]
[assembly: AssemblyFileVersion("1.1.0.0")]

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new ReaderWindow());
    }
}

internal sealed class ReaderWindow : Form
{
    private const string AppHost = "read-to-me.example";
    private const string StartUrl = "https://" + AppHost + "/index.html";
    private const string RuntimeDownloadUrl = "https://developer.microsoft.com/microsoft-edge/webview2/";

    private readonly Label status = new Label
    {
        Dock = DockStyle.Fill,
        Text = "กำลังเปิดฟังให้หน่อย…",
        TextAlign = ContentAlignment.MiddleCenter,
        Font = new Font("Leelawadee UI", 14F),
        ForeColor = Color.FromArgb(21, 44, 72),
        Padding = new Padding(24),
        UseMnemonic = false
    };

    private readonly WebView2 reader = new WebView2
    {
        Dock = DockStyle.Fill,
        Visible = false,
        AccessibleName = "ฟังให้หน่อย",
        DefaultBackgroundColor = Color.FromArgb(246, 249, 252)
    };

    public ReaderWindow()
    {
        Text = "ฟังให้หน่อย · Read to Me";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition = FormStartPosition.CenterScreen;
        AutoScaleMode = AutoScaleMode.Dpi;
        ClientSize = new Size(1080, 750);
        MinimumSize = new Size(365, 480);
        BackColor = Color.FromArgb(246, 249, 252);
        Controls.Add(reader);
        Controls.Add(status);
        Shown += InitializeReader;
    }

    private async void InitializeReader(object sender, EventArgs args)
    {
        var assets = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "app");
        if (!File.Exists(Path.Combine(assets, "index.html")))
        {
            ShowFailure("หาไฟล์ของแอปไม่พบ กรุณาแตก ZIP ทั้งหมด แล้วเปิด ReadToMe.exe จากโฟลเดอร์ที่แตกไฟล์");
            return;
        }

        try
        {
            var profile = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "ReadToMe", "WebView");
            var environment = await CoreWebView2Environment.CreateAsync(null, profile);
            if (IsDisposed || Disposing) return;
            await reader.EnsureCoreWebView2Async(environment);
            if (IsDisposed || Disposing) return;

            var view = reader.CoreWebView2;
            view.SetVirtualHostNameToFolderMapping(AppHost, assets, CoreWebView2HostResourceAccessKind.Deny);
            view.Settings.AreDevToolsEnabled = false;
            view.Settings.AreHostObjectsAllowed = false;
            view.Settings.IsWebMessageEnabled = false;
            view.NavigationStarting += (web, e) => e.Cancel = !IsAppAddress(e.Uri);
            view.NewWindowRequested += (web, e) => e.Handled = true;
            view.PermissionRequested += (web, e) =>
            {
                if (!IsAppAddress(e.Uri) || e.PermissionKind != CoreWebView2PermissionKind.Camera)
                    e.State = CoreWebView2PermissionState.Deny;
            };
            view.NavigationCompleted += FinishNavigation;
            view.Navigate(StartUrl);
        }
        catch (WebView2RuntimeNotFoundException)
        {
            const string missing = "กรุณาติดตั้ง Microsoft Edge WebView2 Runtime แล้วเปิดแอปอีกครั้ง";
            ShowFailure(missing);
            if (MessageBox.Show(this, missing + "\n\nเปิดหน้าดาวน์โหลดของ Microsoft หรือไม่?",
                Text, MessageBoxButtons.YesNo, MessageBoxIcon.Information) == DialogResult.Yes)
            {
                Process.Start(new ProcessStartInfo(RuntimeDownloadUrl) { UseShellExecute = true });
            }
        }
        catch (Exception)
        {
            if (!IsDisposed && !Disposing)
                ShowFailure("เปิดหน้าต่างแอปไม่สำเร็จ ลองปิดแล้วเปิดใหม่ หากยังเปิดไม่ได้ ให้ตรวจสอบ Microsoft Edge WebView2 Runtime");
        }
    }

    private static bool IsAppAddress(string address)
    {
        Uri uri;
        return Uri.TryCreate(address, UriKind.Absolute, out uri)
            && uri.Scheme == Uri.UriSchemeHttps && uri.Host == AppHost && uri.IsDefaultPort;
    }

    private void FinishNavigation(object sender, CoreWebView2NavigationCompletedEventArgs args)
    {
        if (!args.IsSuccess)
        {
            ShowFailure("เปิดหน้าหลักไม่สำเร็จ กรุณาแตก ZIP ใหม่ทั้งโฟลเดอร์แล้วเปิดแอปอีกครั้ง");
            return;
        }
        status.Hide();
        reader.Show();
        reader.Focus();
        reader.CoreWebView2.NavigationCompleted -= FinishNavigation;
    }

    private void ShowFailure(string message)
    {
        reader.Hide();
        status.Text = message;
        status.Show();
    }
}
