# Minikura firmware

M5StickC Plus2 + NimBLE + PCA9685 + PCF8575。

## 書き込み

通常の PowerShell では `pio` が PATH に入っていないことがあります。
その場合はフルパスで実行してください。

```powershell
cd firmware
& "$env:USERPROFILE\.platformio\penv\Scripts\pio.exe" run -e m5stickc-plus2 -t upload
& "$env:USERPROFILE\.platformio\penv\Scripts\pio.exe" device monitor -b 115200
```

VSCode の **PlatformIO: New Terminal** から実行すれば `pio` がそのまま使えます。

## ローカル操作（デバッグ）

- **BtnA**: 選択中の扉を開く
- **BtnB**: 扉選択を切り替え

## BLE

デバイス名 `Minikura`。GATT 仕様はリポジトリ直下 `README.md` を参照。
