# Installer Icons

This directory contains the packaged desktop icons for the Tauri installer.

- `kyuubiki-app.png`
  Main application icon used for the installer window/app bundle.
- `kyuubiki-app.icns`
  macOS application icon bundle.
- `kyuubiki-app.ico`
  Windows application icon bundle.

Generate the badge and platform files here from [the shared artwork](../../../../assets/icons/app/kyuubiki.png)
with `./scripts/kyuubiki generate-desktop-icon-variants` on macOS.
The 1024px PNG is also the source for the smaller Linux menu sizes.
