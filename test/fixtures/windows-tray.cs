using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

// 模拟关闭窗口后驻留的客户端，保留 Windows 会话结束消息的默认处理。
class TrayFixture : Form {
    protected override void OnFormClosing(FormClosingEventArgs e) {
        base.OnFormClosing(e);
        if (e.CloseReason == CloseReason.UserClosing) {
            e.Cancel = true;
            Hide();
        }
    }
    [STAThread]
    static void Main() {
        var form = new TrayFixture();
        var expiry = new Timer { Interval = 90000 };
        expiry.Tick += delegate { Environment.Exit(1); };
        expiry.Start();
        form.Shown += delegate {
            form.Close();
            File.WriteAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,
                Process.GetCurrentProcess().Id + ".ready"), "");
        };
        Application.Run(form);
    }
}
