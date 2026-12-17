import { spawn } from "node:child_process";
import { join } from "node:path";
import { playtestLive } from "../dist/playtest-live/index.js";

// Local user entry point only. The MCP server and normal CLI do not import this script.
const [confirm,sandboxDir,sessionId,roundId,...extra] = process.argv.slice(2);
if (process.platform !== "win32" || confirm !== "--show-local" || !sandboxDir || !sessionId || !roundId || extra.length) {
  console.error("Windows: node scripts/open-playtest-live-frame.mjs --show-local ABS_GAME_DIR SESSION_UUID ROUND_UUID");
  process.exitCode = 1;
} else {
  const win = process.env.SystemRoot;
  if (!win || !/^[A-Za-z]:\\/.test(win)) throw Error("Windows PowerShell path unavailable.");
  const display = [
    "$t=[Console]::In.ReadLine();$b=[Console]::In.ReadLine()",
    "if(!$t -or !$b -or $b.Length -gt 131072){exit 1}",
    "$end=[long]::Parse($t);if([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() -ge $end){exit 1}",
    "Add-Type -AssemblyName PresentationFramework",
    "$m=[IO.MemoryStream]::new([Convert]::FromBase64String($b))",
    "try{$p=[Windows.Media.Imaging.BitmapImage]::new();$p.BeginInit();$p.CacheOption='OnLoad';$p.StreamSource=$m;$p.EndInit();$p.Freeze()}finally{$m.Dispose()}",
    "if([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() -ge $end){exit 1}",
    "$img=[Windows.Controls.Image]::new();$img.Source=$p",
    "$w=[Windows.Window]::new();$w.Title='Playtest: local frame';$w.ShowActivated=$false;$w.ShowInTaskbar=$false",
    "$w.SizeToContent='WidthAndHeight';$w.WindowStyle='ToolWindow';$w.ResizeMode='NoResize';$w.Content=$img",
    "$clock=[Windows.Threading.DispatcherTimer]::new();$clock.Interval=[TimeSpan]::FromMilliseconds(50)",
    "$clock.Add_Tick({if([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() -ge $end){$clock.Stop();$w.Close()}});$clock.Start()",
    "$w.Add_Closed({[Windows.Threading.Dispatcher]::CurrentDispatcher.InvokeShutdown()});$w.Show();[Windows.Threading.Dispatcher]::Run()",
  ].join(";");
  let view;
  const result = await playtestLive({action:"frame",sandboxDir,sessionId,roundId,confirmed:true,timeoutMs:1800},
    (bytes,expiresAt,stillValid) => {
      if (!stillValid()) return;
      view = new Promise(resolve => {
        const child=spawn(join(win,"System32","WindowsPowerShell","v1.0","powershell.exe"),
          ["-NoProfile","-NonInteractive","-Sta","-EncodedCommand",Buffer.from(display,"utf16le").toString("base64")],
          {stdio:["pipe","ignore","ignore"],windowsHide:true});
        const timer=setInterval(()=>{ if (!stillValid()) child.kill(); },50);
        const stop = ok => { clearInterval(timer); resolve(ok); };
        child.once("error",()=>stop(false));
        child.once("exit",code=>stop(code===0));
        child.stdin.on("error",()=>{ child.kill(); });
        child.stdin.end(String(expiresAt)+"\n"+bytes.toString("base64")+"\n","ascii");
      });
    });
  if (!result.ok) { console.error(result.code + ": " + result.message); process.exitCode=1; }
  else if (!view || !(await view)) {
    console.error("The local frame was not displayed, expired, or the session was revoked.");
    process.exitCode=1;
  }
}
