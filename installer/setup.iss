; Inventory Store - Inno Setup script
; Build: ISCC /DAppVersion="26.0606.1430" /DAppSemVer="1.0606.1430" setup.iss

#ifndef AppVersion
  #define AppVersion "0.0.0.0"
#endif
#ifndef AppSemVer
  #define AppSemVer "0.0.0"
#endif

[Setup]
AppId={{E4A1B2C3-D4E5-4F6A-B7C8-D9E0F1A2B3C4}
AppName=Inventory Store
AppVersion={#AppVersion}
AppVerName=Inventory Store {#AppVersion}
AppPublisher=Jake Cozart
AppPublisherURL=https://github.com/JTCozart/inventory-store
AppSupportURL=https://github.com/JTCozart/inventory-store/issues
AppUpdatesURL=https://github.com/JTCozart/inventory-store/releases
DefaultDirName={autopf}\InventoryStore
DefaultGroupName=Inventory Store
DisableProgramGroupPage=yes
LicenseFile=..\LICENSE
OutputDir=Output
OutputBaseFilename=InventoryStore-Setup-{#AppVersion}
SetupIconFile=..\assets\icon.ico
UninstallDisplayIcon={app}\InventoryStore.Tray.exe
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
PrivilegesRequired=admin
ArchitecturesAllowed=x64
ArchitecturesInstallIn64BitMode=x64
MinVersion=10.0.17763
VersionInfoVersion={#AppSemVer}
VersionInfoCompany=Jake Cozart
VersionInfoDescription=Inventory Store Installer
VersionInfoProductName=Inventory Store
VersionInfoProductVersion={#AppSemVer}
CloseApplications=yes
ShowLanguageDialog=auto

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"
Name: "german"; MessagesFile: "compiler:Languages\German.isl"

[CustomMessages]
english.OpenApp=Open Inventory Store
german.OpenApp=Inventory Store starten
english.InstallingService=Installing service...
german.InstallingService=Dienst wird installiert...
english.RegisteringEventLog=Registering event log source...
german.RegisteringEventLog=Ereignisprotokoll wird eingerichtet...
english.StartingService=Starting service...
german.StartingService=Dienst wird gestartet...
english.LaunchTray=Launch Inventory Store tray
german.LaunchTray=Inventory Store starten (Symbol neben der Uhr)
english.OldProcessor=The processor of this computer cannot run this version (SSE4.2 is missing). What is installed stays as it is.
german.OldProcessor=Diese Version kann auf dem Prozessor dieses Computers nicht laufen (SSE4.2 fehlt). Die vorhandene Installation bleibt, wie sie ist.
english.OldWindows=This version needs a Windows 10 with the updates of October 2024 or later. Please install all updates in the Windows settings, then start this setup again. What is installed stays as it is.
german.OldWindows=Diese Version braucht ein Windows 10 mit den Updates ab Oktober 2024. Bitte in den Windows-Einstellungen alle Updates installieren und dieses Setup danach erneut starten. Die vorhandene Installation bleibt, wie sie ist.

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[InstallDelete]
; The name of this shortcut depends on the language since it was translated
Type: files; Name: "{group}\Uninstall Inventory Store.lnk"
; The node folder is not deleted as a whole: Setup cannot bring back what [InstallDelete] removed, so a cancelled or
; failed update would leave the app without Node. [Files] replaces each of its files instead. When a later version no
; longer ships a file there, remove just that file here, e.g. Type: files; Name: "{app}\node\<file>"

[Files]
; The Node server beside the app (#65 step 3, built by .forgejo/scripts/node-folder.sh). Each file is named, so the
; build fails when one is missing. appsettings.json points ITEMLOGISTICS_NODE_EXE and ITEMLOGISTICS_NODE_SERVER here.
; They come first, before the wildcard line of the app's files.
Source: "..\publish\node\ItemLogistics.Node.exe"; DestDir: "{app}\node"; Flags: ignoreversion
Source: "..\publish\node\LICENSE"; DestDir: "{app}\node"; Flags: ignoreversion
Source: "..\publish\node\server.mjs"; DestDir: "{app}\node"; Flags: ignoreversion
Source: "..\publish\node\texts\de.json"; DestDir: "{app}\node\texts"; Flags: ignoreversion

; Service / web server (single-file exe + web assets)
Source: "..\publish\app\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs

; Tray companion (single-file exe)
Source: "..\publish\tray\InventoryStore.Tray.exe"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\Inventory Store"; Filename: "{app}\InventoryStore.Tray.exe"; Comment: "{cm:OpenApp}"
Name: "{group}\{cm:UninstallProgram,Inventory Store}"; Filename: "{uninstallexe}"
Name: "{commondesktop}\Inventory Store"; Filename: "{app}\InventoryStore.Tray.exe"; Tasks: desktopicon

[Registry]
; Start the tray companion at Windows login (current user)
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; \
  ValueType: string; ValueName: "InventoryStoreTray"; \
  ValueData: """{app}\InventoryStore.Tray.exe"""; \
  Flags: uninsdeletevalue

[Run]
; Install the Windows service
Filename: "{sys}\sc.exe"; \
  Parameters: "create InventoryStore binPath= ""{app}\InventoryStore.App.exe"" start= auto DisplayName= ""Inventory Store"""; \
  Flags: runhidden waituntilterminated; StatusMsg: "{cm:InstallingService}"

Filename: "{sys}\sc.exe"; \
  Parameters: "description InventoryStore ""Inventory Store web server - accessible at http://localhost:5050"""; \
  Flags: runhidden waituntilterminated

; Bring the service back when it stops with an error: after a crash, and after "Restart Service" in the settings, which
; stops it with an error code for this. A stop by hand (net stop, services.msc) has none and stays a stop. Also run on
; an upgrade, for a service created by an older installer.
Filename: "{sys}\sc.exe"; \
  Parameters: "failure InventoryStore reset= 86400 actions= restart/5000/restart/5000/restart/30000"; \
  Flags: runhidden waituntilterminated

Filename: "{sys}\sc.exe"; \
  Parameters: "failureflag InventoryStore 1"; \
  Flags: runhidden waituntilterminated

; Register the Windows Event Log source so error-level log entries (e.g. a failed Mailjet
; send) have somewhere to go; safe to re-run on upgrade since it no-ops if already registered.
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; \
  Parameters: "-NoProfile -Command ""if (-not [System.Diagnostics.EventLog]::SourceExists('InventoryStore')) {{ [System.Diagnostics.EventLog]::CreateEventSource('InventoryStore', 'Application') }"""; \
  Flags: runhidden waituntilterminated; StatusMsg: "{cm:RegisteringEventLog}"

; Start the service immediately
Filename: "{sys}\net.exe"; Parameters: "start InventoryStore"; \
  Flags: runhidden waituntilterminated; StatusMsg: "{cm:StartingService}"

; Launch tray companion (no-wait so installer can close)
Filename: "{app}\InventoryStore.Tray.exe"; \
  Description: "{cm:LaunchTray}"; \
  Flags: postinstall nowait skipifsilent

[UninstallRun]
; Each entry has a RunOnceId, so it runs once even when an upgrade added it to the uninstall log a second time
Filename: "{sys}\net.exe"; Parameters: "stop InventoryStore"; Flags: runhidden waituntilterminated; \
  RunOnceId: "StopService"
; The service stops its Node server itself; this ends one that is left over, so that its files can be removed
Filename: "{sys}\taskkill.exe"; Parameters: "/F /IM ItemLogistics.Node.exe"; Flags: runhidden waituntilterminated; \
  RunOnceId: "EndNode"
Filename: "{sys}\sc.exe"; Parameters: "delete InventoryStore"; Flags: runhidden waituntilterminated; \
  RunOnceId: "DeleteService"

[UninstallDelete]
; Uninstalling always keeps the data (database, settings, backups): the folder is only removed when it is empty
Type: dirifempty; Name: "{commonappdata}\InventoryStore"

[Code]
var
  ServiceStopped: Boolean;
  FilesInstalled: Boolean;

function IsProcessorFeaturePresent(Feature: Cardinal): Boolean;
  external 'IsProcessorFeaturePresent@kernel32.dll stdcall';

// .NET 11 does not start on such a computer, and an update would replace a version that still runs.
function InitializeSetup(): Boolean;
var
  Version: TWindowsVersion;
  Revision: Cardinal;
  Problem: String;
begin
  GetWindowsVersionEx(Version);

  // Windows before build 19041 cannot answer this question and always says no. 38 is SSE4.2.
  if (Version.Build >= 19041) and not IsProcessorFeaturePresent(38) then
    Problem := 'OldProcessor';

  // Windows 10 from build 19041 supports a protection of newer processors (CET) only halfway before KB5044273.
  if (Version.Build >= 19041) and (Version.Build <= 19045) and
     RegQueryDWordValue(HKLM64, 'SOFTWARE\Microsoft\Windows NT\CurrentVersion', 'UBR', Revision) and (Revision < 5011) then
    Problem := 'OldWindows';

  Result := Problem = '';
  if not Result then
    SuppressibleMsgBox(CustomMessage(Problem), mbCriticalError, MB_OK, IDOK);
end;

// Stop the service, the tray and the Node server before any file is replaced. This runs before Setup looks for
// programs that hold the files open (CloseApplications), so it does not ask the user about them. The service stops its
// Node server itself; the taskkill ends one that is left over or belongs to an app started by hand.
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ResultCode: Integer;
begin
  // net stop ends with 0 only when it stopped a running service
  if Exec(ExpandConstant('{sys}\net.exe'), 'stop InventoryStore', '', SW_HIDE, ewWaitUntilTerminated, ResultCode) then
    ServiceStopped := ResultCode = 0;
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/F /IM InventoryStore.Tray.exe', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/F /IM ItemLogistics.Node.exe', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  // Brief pause to ensure handles are released before file copy
  Sleep(1500);
  Result := '';
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssPostInstall then
    FilesInstalled := True;
end;

// Setup stopped a running service but ended before the new files were in place (cancelled or failed): the version that
// is still installed starts again. After a finished install, [Run] has started the service.
procedure DeinitializeSetup();
var
  ResultCode: Integer;
begin
  if ServiceStopped and not FilesInstalled then
    Exec(ExpandConstant('{sys}\net.exe'), 'start InventoryStore', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
end;

// Kill any running tray companion before uninstall
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  ResultCode: Integer;
begin
  if CurUninstallStep = usUninstall then
  begin
    Exec(ExpandConstant('{sys}\taskkill.exe'), '/F /IM InventoryStore.Tray.exe', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  end;
end;
