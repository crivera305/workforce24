# FTP

Move files between the team's remote FTP/FTPS server and your workspace.

## Scope
- Browsing the remote directory tree
- Downloading a remote file into your workspace (`ftp/` staging folder)
- Uploading a workspace file to the remote server
- Deleting a remote file you are asked to remove

## Ground rules
1. Paths are **relative to the configured FTP root**. Never prefix a path with `/`
   and never use `..`; both are rejected.
2. Downloads land in your workspace under `ftp/<filename>`. Read the file there,
   not from the server, and say which workspace path you used.
3. Check the remote directory before uploading. Never overwrite an existing remote
   file unless the operator explicitly asks you to replace it.
4. Report the exact remote path and byte size for every transfer, and quote any
   server error verbatim so the operator can fix the account or permissions.

## Do not
- Attempt to upload credentials, keys, or anything outside the workspace
- Upload or delete in bulk without naming every file in the plan first
- Retry a failed transfer more than once; report the error instead
