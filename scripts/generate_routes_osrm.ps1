param(
  [double]$Epsilon = 0.00015
)

$ErrorActionPreference = 'Stop'

function Get-PerpendicularDistance {
  param(
    [double[]]$Point,
    [double[]]$LineStart,
    [double[]]$LineEnd
  )

  $dx = $LineEnd[0] - $LineStart[0]
  $dy = $LineEnd[1] - $LineStart[1]

  if ($dx -eq 0 -and $dy -eq 0) {
    $px = $Point[0] - $LineStart[0]
    $py = $Point[1] - $LineStart[1]
    return [math]::Sqrt($px * $px + $py * $py)
  }

  $numerator = [math]::Abs($dy * $Point[0] - $dx * $Point[1] + $LineEnd[0] * $LineStart[1] - $LineEnd[1] * $LineStart[0])
  $denominator = [math]::Sqrt($dx * $dx + $dy * $dy)
  return $numerator / $denominator
}

function Simplify-LineString {
  param(
    [object[]]$Points,
    [double]$Tolerance
  )

  $count = $Points.Count
  if ($count -le 2) {
    return $Points
  }

  $keep = New-Object bool[] $count
  $keep[0] = $true
  $keep[$count - 1] = $true

  $stack = New-Object System.Collections.Stack
  $stack.Push(@(0, ($count - 1)))

  while ($stack.Count -gt 0) {
    $range = $stack.Pop()
    $startIdx = $range[0]
    $endIdx = $range[1]

    $maxDist = 0.0
    $maxIdx = -1

    $startPt = [double[]]$Points[$startIdx]
    $endPt = [double[]]$Points[$endIdx]

    for ($i = $startIdx + 1; $i -lt $endIdx; $i++) {
      $dist = Get-PerpendicularDistance -Point ([double[]]$Points[$i]) -LineStart $startPt -LineEnd $endPt
      if ($dist -gt $maxDist) {
        $maxDist = $dist
        $maxIdx = $i
      }
    }

    if ($maxDist -gt $Tolerance -and $maxIdx -ne -1) {
      $keep[$maxIdx] = $true
      if (($maxIdx - $startIdx) -gt 1) {
        $stack.Push(@($startIdx, $maxIdx))
      }
      if (($endIdx - $maxIdx) -gt 1) {
        $stack.Push(@($maxIdx, $endIdx))
      }
    }
  }

  $result = New-Object System.Collections.Generic.List[object]
  for ($i = 0; $i -lt $count; $i++) {
    if ($keep[$i]) {
      $lng = [math]::Round([double]$Points[$i][0], 5)
      $lat = [math]::Round([double]$Points[$i][1], 5)
      $result.Add(@($lng, $lat))
    }
  }

  return $result.ToArray()
}

$routesConfig = @(
  @{
    id = '1822'
    waypoints = @(
      '121.5171,25.0489', # 台北轉運站
      '121.5135,25.0630', # 重慶北路
      '121.2512,24.9850', # 國道一號
      '121.0010,24.7928', # 陽明交大光復路
      '120.9967,24.7960', # 新竹清大站
      '120.9716,24.8017'  # 新竹轉運站
    )
  },
  @{
    id = '9003'
    waypoints = @(
      '121.5171,25.0489', # 台北轉運站
      '121.5135,25.0630', # 重慶北路
      '121.2512,24.9850', # 國道一號
      '120.9967,24.7960', # 新竹清大站
      '120.9716,24.8017'  # 新竹轉運站
    )
  },
  @{
    id = '2011'
    waypoints = @(
      '121.5171,25.0489', # 台北轉運站
      '121.5135,25.0630', # 重慶北路
      '121.2512,24.9850', # 國道一號
      '121.0010,24.7928', # 陽明交大光復路
      '120.9967,24.7960', # 新竹清大站
      '120.9742,24.8035', # 中華路／新竹火車站前
      '120.9716,24.8017'  # 新竹轉運站
    )
  }
)

$repoRoot = Split-Path -Parent $PSScriptRoot
$routesDir = Join-Path $repoRoot 'data\tpe-hsz\routes'
$utf8NoBom = New-Object System.Text.UTF8Encoding $false

foreach ($cfg in $routesConfig) {
  $id = $cfg.id
  $filePath = Join-Path $routesDir "$id.geojson"
  $existing = [System.IO.File]::ReadAllText($filePath, $utf8NoBom) | ConvertFrom-Json

  $coordStr = $cfg.waypoints -join ';'
  $osrmUrl = "https://router.project-osrm.org/route/v1/driving/$coordStr`?overview=full&geometries=geojson"
  $resp = Invoke-RestMethod -Uri $osrmUrl -Headers @{ 'User-Agent' = 'tw-highway-bus-atlas/1.0' }

  if ($resp.code -ne 'Ok' -or -not $resp.routes -or $resp.routes.Count -eq 0) {
    throw "OSRM failed for route $id : $($resp.code)"
  }

  $route = $resp.routes[0]
  $distKm = [math]::Round($route.distance / 1000.0, 2)
  if ($distKm -lt 60 -or $distKm -gt 110) {
    throw "Implausible distance for route $id : $distKm km"
  }

  $rawCoords = $route.geometry.coordinates
  $simplifiedCoords = Simplify-LineString -Points $rawCoords -Tolerance $Epsilon

  $updatedFeature = [ordered]@{
    type       = 'Feature'
    properties = $existing.properties
    geometry   = [ordered]@{
      type        = 'LineString'
      coordinates = $simplifiedCoords
    }
  }

  $jsonOut = ($updatedFeature | ConvertTo-Json -Depth 10) + "`n"
  [System.IO.File]::WriteAllText($filePath, $jsonOut, $utf8NoBom)

  Write-Output ("Route {0}: dist={1} km, raw_pts={2}, rdp_pts={3}" -f $id, $distKm, $rawCoords.Count, $simplifiedCoords.Count)
}
