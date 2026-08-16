' Create a desktop shortcut to the dsh desktop shell (Windows).
'
' Run once after installing the plugin to place a "DeepSeek Harness" icon on
' your desktop:  wscript create-shortcut.vbs
Option Explicit
Dim shell, fso, root, ws, lnk, sc, iconPath
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
root = fso.GetParentFolderName(WScript.ScriptFullName)
ws = shell.SpecialFolders("Desktop")
lnk = ws & "\DeepSeek Harness.lnk"
Set sc = shell.CreateShortcut(lnk)
sc.TargetPath = shell.ExpandEnvironmentStrings("%SystemRoot%\System32\wscript.exe")
sc.Arguments = """" & root & "\start-hidden.vbs"""
sc.WorkingDirectory = root
sc.Description = "DeepSeek Harness 桌面应用"
iconPath = root & "\icon.png"
If fso.FileExists(iconPath) Then sc.IconLocation = iconPath & ",0"
sc.Save
WScript.Echo "已创建桌面快捷方式: " & lnk
