# Installs SilentFiles on Windows:
#   irm https://github.com/Silent-Protocol-Inc/SilentFiles/releases/latest/download/install.ps1 | iex
#
# SILENTFILES_VERSION   a version such as v1.0.0 (default: the latest)
# SILENTFILES_BIN       the folder to install into (default: %LOCALAPPDATA%\Programs\SilentFiles)
# SILENTFILES_DOWNLOAD  another place to download from: an address or a folder
#
# For a private copy of the repository, the GitHub command line program gh fetches the files, signed in to an account with access.

# In a block of its own, so that nothing changes in the window it runs in.
& {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue' # The progress bar makes downloads many times slower in Windows PowerShell.
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

    $repo = 'Silent-Protocol-Inc/SilentFiles'
    # The x86_64 build also runs on ARM: Windows 11 translates it.
    if (-not [Environment]::Is64BitOperatingSystem) { throw 'SilentFiles needs a 64-bit Windows.' }
    $package = 'silentfiles-x86_64-pc-windows-msvc.zip'
    $bin = if ($env:SILENTFILES_BIN) { $env:SILENTFILES_BIN } else { Join-Path $env:LOCALAPPDATA 'Programs\SilentFiles' }
    $version = $env:SILENTFILES_VERSION
    $place = $env:SILENTFILES_DOWNLOAD
    $work = Join-Path ([IO.Path]::GetTempPath()) ([Guid]::NewGuid())
    New-Item -ItemType Directory $work | Out-Null

    function Get-Part($name) {
        $target = Join-Path $work $name
        if ($place -and (Test-Path $place)) { Copy-Item (Join-Path $place $name) $target; return }
        $from = if ($place) { $place } elseif ($version) { "https://github.com/$repo/releases/download/$version" } else { "https://github.com/$repo/releases/latest/download" }
        try { Invoke-WebRequest -UseBasicParsing "$from/$name" -OutFile $target }
        catch {
            if ($place -or -not (Get-Command gh -ErrorAction SilentlyContinue)) { throw "$name could not be downloaded from $from." }
            $which = @(if ($version) { $version })
            gh release download @which --repo $repo --pattern $name --dir $work --clobber
            if ($LASTEXITCODE) { throw "$name could not be downloaded with gh." }
        }
    }

    try {
        Write-Host "Downloading $package"
        Get-Part $package
        Get-Part 'SHA256SUMS'
        $line = Get-Content (Join-Path $work 'SHA256SUMS') | Where-Object { ($_ -split '\s+')[1] -eq $package }
        if (-not $line) { throw "SHA256SUMS does not name $package." }
        $found = (Get-FileHash -Algorithm SHA256 (Join-Path $work $package)).Hash
        if ($found -ne ($line -split '\s+')[0]) { throw 'The download is damaged or was changed: its checksum is wrong.' }

        Expand-Archive (Join-Path $work $package) (Join-Path $work 'files')
        New-Item -ItemType Directory -Force $bin | Out-Null
        $program = Join-Path $bin 'silentfiles.exe'
        # Windows does not replace a running program, but it lets one be renamed.
        Remove-Item "$program.old" -ErrorAction SilentlyContinue
        if (Test-Path $program) { Move-Item -Force $program "$program.old" }
        Move-Item (Join-Path $work 'files\silentfiles.exe') $program
        Remove-Item "$program.old" -ErrorAction SilentlyContinue
        $installed = & $program --version
        if ($LASTEXITCODE) { throw 'The program does not start on this computer.' }

        $path = [Environment]::GetEnvironmentVariable('Path', 'User')
        if (($path -split ';') -notcontains $bin) {
            [Environment]::SetEnvironmentVariable('Path', (@($path, $bin) -ne '' -join ';'), 'User')
        }
        if (($env:Path -split ';') -notcontains $bin) { $env:Path += ";$bin" }
        Write-Host "Installed $installed to $bin"
        Write-Host ''
        Write-Host 'Start it with the folder you want to open:'
        Write-Host '  silentfiles $HOME\Documents'
    }
    finally { Remove-Item -Recurse -Force $work }
}
