@echo off
setlocal
pushd "%~dp0"
set "fx=%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319"
"%fx%\csc.exe" /nologo /target:exe /main:RuntimeChecks /platform:x64 /optimize+ /codepage:65001 /resource:Board.xaml,Board.xaml /out:RuntimeChecks.exe /r:"%fx%\WPF\PresentationFramework.dll" /r:"%fx%\WPF\PresentationCore.dll" /r:"%fx%\WPF\WindowsBase.dll" /r:"%fx%\System.Xaml.dll" /r:"%fx%\System.Web.Extensions.dll" /r:"%fx%\System.Security.dll" /r:"%fx%\System.Management.dll" /r:"%fx%\System.Windows.Forms.dll" Board.cs Datasets.cs RelatedDatasets.cs DatasetExplorer.cs LibrarySearch.cs Onboarding.cs Activity.cs DailyActivity.cs ActivityFeed.cs Rediscover.cs ActivitySessions.cs ActivityNavigation.cs Dialogs.cs Shell.cs Runtime.cs Ubuntu.cs Coverage.cs LiveBoard.cs WindowsFolder.cs WindowsIdentity.cs Launchers.cs Compose.cs UbuntuApps.cs test\ComposeChecks.cs test\WindowsIdentityChecks.cs test\RuntimeChecks.cs
if errorlevel 1 goto done
RuntimeChecks.exe
:done
set "result=%errorlevel%"
popd
exit /b %result%
