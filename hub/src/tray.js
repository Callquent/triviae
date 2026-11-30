// Icône dans la zone de notification de Windows (à côté de l'horloge) : « Ouvrir Triviae » / « Quitter Triviae ».
// Elle remplace la fenêtre noire : on voit que Triviae tourne et on peut l'arrêter sans passer par le navigateur.
// Tout est facultatif : si PowerShell échoue, Triviae fonctionne quand même (la page d'accueil a un bouton « Quitter »).
const path = require("path");
const { spawn } = require("child_process");
const { isWin, ASSETS } = require("./config");

const q = (s) => String(s).replace(/'/g, "''");

function start(port, announce) {
  if (!isWin || process.env.MA_NO_TRAY) return;
  const script = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$script:port = ${Number(port)}
$script:owner = ${Number(process.pid)}
[System.Windows.Forms.Application]::EnableVisualStyles()
$script:n = New-Object System.Windows.Forms.NotifyIcon
$script:n.Icon = New-Object System.Drawing.Icon('${q(path.join(ASSETS, "icon.ico"))}')
$script:n.Text = 'Triviae'
$menu = New-Object System.Windows.Forms.ContextMenuStrip
$open = $menu.Items.Add('Ouvrir Triviae')
$open.Font = New-Object System.Drawing.Font($open.Font, [System.Drawing.FontStyle]::Bold)
$quit = $menu.Items.Add('Quitter Triviae')
$script:n.ContextMenuStrip = $menu
$openAction = { Start-Process ('http://localhost:' + $script:port + '/') }
$open.add_Click($openAction)
$script:n.add_DoubleClick($openAction)
$stop = {
  try { Invoke-WebRequest -UseBasicParsing -Method Post -Uri ('http://127.0.0.1:' + $script:port + '/hub/quit') -Headers @{ Origin = ('http://127.0.0.1:' + $script:port) } -TimeoutSec 5 | Out-Null } catch {}
  $script:n.Visible = $false
  $script:n.Dispose()
  [System.Windows.Forms.Application]::Exit()
}
$quit.add_Click($stop)
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 3000
$timer.add_Tick({
  if (-not (Get-Process -Id $script:owner -ErrorAction SilentlyContinue)) {
    $script:n.Visible = $false
    $script:n.Dispose()
    [System.Windows.Forms.Application]::Exit()
  }
})
$timer.Start()
$script:n.Visible = $true
${announce ? "$script:n.ShowBalloonTip(4000, 'Triviae', 'Triviae est en marche. Cliquez sur l’icône pour ouvrir vos applications.', [System.Windows.Forms.ToolTipIcon]::Info)" : ""}
[System.Windows.Forms.Application]::Run()
`;
  try {
    const p = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], {
      windowsHide: true,
      detached: true,
      stdio: "ignore",
    });
    p.on("error", () => {});
    p.unref();
  } catch {}
}

module.exports = { start };
