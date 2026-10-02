Set WshShell = CreateObject("WScript.Shell")
WshShell.CurrentDirectory = "H:\Mon disque\Tri-Angle\electron-app"
WshShell.Run "npx electron .", 0, False
