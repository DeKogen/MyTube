' git pull for this repo without a console window. Used by the optional scheduled task.
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
repo = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
sh.Run "git -C """ & repo & """ pull --ff-only --quiet", 0, True
