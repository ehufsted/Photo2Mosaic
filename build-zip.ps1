# Rebuilds photo2mosaic.zip, the whole app as one download, from the last
# commit: git archive takes the tracked files only, so nothing uncommitted or
# ignored (the zip itself is ignored) gets in. Run it after committing.
#
#   powershell -ExecutionPolicy Bypass -File build-zip.ps1

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$out = Join-Path $root 'photo2mosaic.zip'
git -C $root archive --format=zip -o $out HEAD
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Write-Host "photo2mosaic.zip: $(git -C $root rev-parse --short HEAD), $((Get-Item $out).Length) bytes"
