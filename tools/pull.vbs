' git pull for this repo without a console window. Used by the optional scheduled task.
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
repo = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
If Not (fso.FolderExists(repo & "\.git") Or fso.FileExists(repo & "\.git")) Then WScript.Quit 0
sh.Run "git -C """ & repo & """ pull --ff-only --quiet", 0, True
