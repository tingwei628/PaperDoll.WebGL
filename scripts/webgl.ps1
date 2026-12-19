# Run from a checkout with PowerShell 7. The default builds and publishes only the static site.
[CmdletBinding()]
param([switch]$Test, [switch]$CompareFna, [switch]$Official, [switch]$Serve)

$ErrorActionPreference = 'Stop'
$originalPath = $env:PATH
$originalRoot = $env:DOTNET_ROOT
$originalSources = $env:RestoreSources
Push-Location (Join-Path $PSScriptRoot '..')
try {
    if (Test-Path .libraries/dotnet/dotnet.exe) {
        $env:DOTNET_ROOT = (Resolve-Path .libraries/dotnet).Path
        $env:PATH = $env:DOTNET_ROOT + [IO.Path]::PathSeparator + $env:PATH
    }
    if (!$env:RestoreSources) { $env:RestoreSources = 'https://api.nuget.org/v3/index.json' }

    $demo = 'samples/PaperDoll.Demo.WebGL'
    $tests = 'tests/PaperDoll.WebGL.Tests'
    dotnet publish $demo -c Release -o artifacts/webgl
    if ($LASTEXITCODE) { throw 'NetWasm publish failed' }

    foreach ($file in 'index.html','viewer.css','viewer.mjs','webgl.mjs','mochi.inp',
        'browser/PaperDoll.Demo.WebGL.wasm','browser/PaperDoll.Demo.WebGL.mjs','browser/deployment.json',
        'LICENSE.md','docs/attribution.md','licenses/NetWasm.txt','licenses/dotnet/LICENSE.TXT') {
        if (!(Test-Path -LiteralPath "artifacts/webgl/$file" -PathType Leaf)) { throw "Missing $file" }
    }

    if ($Test -or $CompareFna -or $Official) {
        dotnet test --project tests/PaperDoll.Core.Tests -c Release
        if ($LASTEXITCODE) { throw 'Core tests failed' }
        $options = @()
        if ($CompareFna -or $Official) { $options += '--fna' }
        if ($Official) { $options += '--official' }
        dotnet run --project $tests -c Release -- @options
        if ($LASTEXITCODE) { throw 'Fixture or reference rendering failed' }
        npm ci --prefix $tests --ignore-scripts --no-audit --no-fund
        if ($LASTEXITCODE) { throw 'Playwright restore failed' }
        node "$tests/browser.mjs" @options
        if ($LASTEXITCODE) { throw 'Browser validation failed' }
        if ($Official) {
            node "$tests/official.mjs"
            if ($LASTEXITCODE) { throw 'Official model comparison failed' }
        }
    }

    if ($Serve) {
        node "$tests/serve.mjs" --serve
        if ($LASTEXITCODE) { throw 'Static server failed' }
    }
}
finally {
    $env:PATH = $originalPath
    $env:DOTNET_ROOT = $originalRoot
    $env:RestoreSources = $originalSources
    Pop-Location
}
