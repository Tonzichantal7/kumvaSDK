@echo off
echo ============================================
echo  MinewSensorApp - Install APK on Phone
echo ============================================
echo.

set APK=android\app\build\outputs\apk\debug\app-debug.apk

if not exist "%APK%" (
    echo ERROR: APK not found at %APK%
    echo Please run build-apk.bat first.
    pause
    exit /b 1
)

echo Checking connected devices...
adb devices
echo.

echo Installing APK...
adb install -r "%APK%"
if errorlevel 1 (
    echo.
    echo Install failed. Make sure:
    echo  - USB debugging is enabled on your phone
    echo  - You tapped Allow on the phone popup
    echo  - The phone is connected via USB
    pause
    exit /b 1
)

echo.
echo SUCCESS! App installed on your phone.
echo Look for "MinewSensorApp" in your app drawer.
echo.
pause
