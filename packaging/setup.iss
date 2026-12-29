[Setup]
AppId=Andrei-Dolgolev.service-board
AppName=Service Board
AppVersion={#Version}
AppPublisher=Service Board contributors
AppPublisherURL=https://github.com/Andrei-Dolgolev/service-board
AppUpdatesURL=https://github.com/Andrei-Dolgolev/service-board/releases/latest
DefaultDirName={localappdata}\Programs\Service Board
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.18362
SetupIconFile={#Stage}\service-board.ico
UninstallDisplayIcon={app}\Service Board.exe
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableWelcomePage=yes
WizardStyle=modern
OutputBaseFilename=ServiceBoard-Setup-x64
Compression=lzma2/normal
SolidCompression=yes
CloseApplications=no
RestartApplications=no
VersionInfoVersion={#Version}.0

[Files]
Source: "{#Stage}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs

[Icons]
Name: "{userprograms}\Service Board"; Filename: "{app}\Service Board.exe"; WorkingDir: "{app}"

[Run]
Filename: "{app}\Service Board.exe"; WorkingDir: "{app}"; Description: "Open Service Board"; Flags: postinstall nowait skipifsilent

[Code]
function InitializeSetup(): Boolean;
begin
  Result := IsDotNetInstalled(net48, 0);
  if not Result then
    MsgBox('Service Board needs .NET Framework 4.8. Install Windows updates and run setup again.', mbError, MB_OK);
end;
