' git pull for this repo without a console window. Launched by the mytube:// protocol
' handler (argument: mytube://pull?t=<token>) or by the optional scheduled task.
' Writes update-status.json {token, code} and update-status.txt (git output) into the repo root.
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
repo = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))

token = ""
If WScript.Arguments.Count > 0 Then
  p = InStr(WScript.Arguments(0), "t=")
  If p > 0 Then token = Mid(WScript.Arguments(0), p + 2)
End If
token = Replace(Replace(token, """", ""), "\", "")

out = repo & "\update-status.txt"
code = sh.Run("cmd /c git -C """ & repo & """ pull --ff-only > """ & out & """ 2>&1", 0, True)

Set f = fso.CreateTextFile(repo & "\update-status.json", True)
f.Write "{""token"":""" & token & """,""code"":" & code & "}"
f.Close
