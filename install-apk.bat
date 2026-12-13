@echo off 
setlocal 
set "DL=C:\Users\Workd\Downloads\" 
set "APK_DIR=C:\Users\Workd\Downloads\couplets-android-apk" 
set "ADB=C:\Users\Workd\Downloads\platform-tools-latest-windows\platform-tools\adb.exe" 
set "PKG=com.example.thelastword" 
for /f "delims=" %%%%F in ('dir /b /a-d /o-d "%%DL%%couplets-android-apk*.zip"') do (echo Extracting: %%%%F & powershell -NoProfile -Command "Expand-Archive -Path '%%DL%%%%%%F' -DestinationPath '%%APK_DIR%%' -Force" & del /q "%%DL%%couplets-android-apk*.zip" & goto :run) 
:run 
"%%ADB%%" uninstall %%PKG%% 
"%%ADB%%" install "%%APK_DIR%%\app-debug.apk" 
"%%ADB%%" shell monkey -p %%PKG%% 1 
pause
