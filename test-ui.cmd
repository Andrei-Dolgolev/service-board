@echo off
setlocal
pushd "%~dp0"
set "fx=%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319"
"%fx%\csc.exe" /nologo /target:exe /main:BoardViewTest /platform:x64 /optimize+ /codepage:65001 /resource:Board.xaml,Board.xaml /out:BoardViewTest.exe /r:"%fx%\WPF\PresentationFramework.dll" /r:"%fx%\WPF\PresentationCore.dll" /r:"%fx%\WPF\WindowsBase.dll" /r:"%fx%\System.Xaml.dll" /r:"%fx%\System.Web.Extensions.dll" /r:"%fx%\System.Security.dll" /r:"%fx%\System.Management.dll" /r:"%fx%\System.Windows.Forms.dll" Board.cs Datasets.cs RelatedDatasets.cs DatasetExplorer.cs LibrarySearch.cs Onboarding.cs Activity.cs DailyActivity.cs ActivityFeed.cs Rediscover.cs ActivitySessions.cs ActivityNavigation.cs Dialogs.cs Shell.cs Runtime.cs Ubuntu.cs Coverage.cs LiveBoard.cs WindowsFolder.cs WindowsIdentity.cs Launchers.cs Compose.cs UbuntuApps.cs test\BoardView.cs test\RetrievalChecks.cs test\DatasetExplorerChecks.cs test\DatasetChecks.cs test\ActivityChecks.cs test\ActivityNavigationChecks.cs test\FeedChecks.cs test\LibrarySearchChecks.cs test\OnboardingChecks.cs test\Demo.cs
if errorlevel 1 goto done
BoardViewTest.exe %1
:done
set "result=%errorlevel%"
popd
exit /b %result%
