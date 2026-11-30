; Installeur Windows de Triviae (Inno Setup 6). Fabriqué par GitHub Actions : voir .github/workflows/paquets.yml
; Compilation à la main : iscc /DAppVersion=1.0.0 /DSourceDir=<dossier "Triviae" dézippé de Triviae-complet.zip> triviae.iss
#ifndef AppVersion
  #define AppVersion "1.0.0"
#endif
#ifndef SourceDir
  #define SourceDir "..\..\build\dist\complet\Triviae"
#endif

[Setup]
AppId={{6F1D2C54-8B7A-4E39-A1C0-5D2E7B9A4F10}
AppName=Triviae
AppVersion={#AppVersion}
AppPublisher=Triviae
; Installation pour l'utilisateur courant : pas de mot de passe administrateur, et le dossier reste modifiable
; (les applications ajoutées vivent dans le sous-dossier « apps »).
PrivilegesRequired=lowest
DefaultDirName={autopf}\Triviae
DisableProgramGroupPage=yes
DisableDirPage=auto
OutputDir=..\..\build\dist
OutputBaseFilename=Triviae-Setup
SetupIconFile=..\..\hub\assets\icon.ico
UninstallDisplayIcon={app}\Triviae.exe
UninstallDisplayName=Triviae
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
ShowLanguageDialog=no
CloseApplications=no

[Languages]
Name: "french"; MessagesFile: "compiler:Languages\French.isl"

[Tasks]
Name: "autostart"; Description: "Démarrer Triviae automatiquement avec Windows"; Flags: unchecked

[Dirs]
Name: "{app}\apps"

[Files]
; le dossier « apps » (vos applications) n'est jamais touché par une mise à jour
Source: "{#SourceDir}\*"; DestDir: "{app}"; Excludes: "apps\*"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{autoprograms}\Triviae"; Filename: "{app}\Triviae.exe"; WorkingDir: "{app}"; Comment: "Vos applications, sur le PC et sur le téléphone"
Name: "{autodesktop}\Triviae"; Filename: "{app}\Triviae.exe"; WorkingDir: "{app}"; Comment: "Vos applications, sur le PC et sur le téléphone"
Name: "{userstartup}\Triviae"; Filename: "{app}\Triviae.exe"; Parameters: "--silent"; WorkingDir: "{app}"; Tasks: autostart

[Run]
Filename: "{app}\Triviae.exe"; Description: "Lancer Triviae"; Flags: nowait postinstall skipifsilent

[UninstallRun]
Filename: "{sys}\taskkill.exe"; Parameters: "/im Triviae.exe /t /f"; Flags: runhidden skipifdoesntexist; RunOnceId: "ArreterTriviae"

[Code]
// Mise à jour : on arrête Triviae (et ses applications) avant de remplacer les fichiers.
procedure StopTriviae();
var
  code: Integer;
begin
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/im Triviae.exe /t /f', '', SW_HIDE, ewWaitUntilTerminated, code);
  Sleep(800);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  StopTriviae();
  Result := '';
end;
