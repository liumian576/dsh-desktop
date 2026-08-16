' Hide-console launcher for the dsh desktop shell (Windows double-click entry).
' Runs desktop\start.mjs through Node with the console window hidden, then
' exits immediately — the desktop app keeps running on its own.
'
' Usage: double-click this file (or point a desktop shortcut at it).
Option Explicit
Dim shell, fso, root, cmd
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
root = fso.GetParentFolderName(WScript.ScriptFullName)
cmd = "node """ & root & "\start.mjs"""
shell.Run cmd, 0, False
