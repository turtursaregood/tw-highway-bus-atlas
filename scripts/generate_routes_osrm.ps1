param(
  [double]$Epsilon = 0.00003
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

function Get-OsrmLeg {
  param(
    [string]$Points,
    [string]$Bearings
  )

  $url = "https://router.project-osrm.org/route/v1/driving/$Points`?overview=full&geometries=geojson"
  if ($Bearings) {
    $url += "&bearings=$Bearings"
  }

  $resp = Invoke-RestMethod -Uri $url -Headers @{ 'User-Agent' = 'tw-highway-bus-atlas/1.0' }
  if ($resp.code -ne 'Ok' -or -not $resp.routes -or $resp.routes.Count -eq 0) {
    throw "OSRM leg failed ($Points): $($resp.code)"
  }

  return $resp.routes[0]
}

# Verified 4-leg bus corridor path:
# 台北轉運站 -> 承德路一/二段 -> 民生西路 -> 重慶北路二/三段 -> 台北交流道
# -> 國道一號 / 五楊高架道路 (中途不下高速公路) -> 新竹交流道
# -> 光復路二段 -> 公園路(公園站) -> 右轉公竹路 -> 左轉客運車專用道(新竹轉運站)
$legsSpec = @(
  @{ points = '121.5177,25.0493;121.5178,25.0572'; bearings = '0,45;0,45' },
  @{ points = '121.5176,25.0574;121.5138,25.0573'; bearings = '270,45;270,45' },
  @{ points = '121.5137,25.0576;120.9918,24.7997'; bearings = '0,45;290,60' },
  @{ points = '120.9918,24.7997;120.97853,24.80230;120.97539,24.80052;120.97454,24.80166'; bearings = '' }
)

$combinedRaw = New-Object System.Collections.Generic.List[object]
$totalDistMeters = 0.0

foreach ($leg in $legsSpec) {
  $route = Get-OsrmLeg -Points $leg.points -Bearings $leg.bearings
  $totalDistMeters += [double]$route.distance
  $coords = $route.geometry.coordinates
  for ($i = 0; $i -lt $coords.Count; $i++) {
    # Skip overlapping junction point when stitching consecutive legs
    if ($combinedRaw.Count -gt 0 -and $i -eq 0) {
      continue
    }
    $combinedRaw.Add($coords[$i])
  }
}

# Append exact OSM 客運車專用道 coordinates (way/434337503 + way/832118995, access=no in OSRM)
$busLaneCoords = @(
  @(120.97447, 24.80164),
  @(120.97318, 24.80087),
  @(120.97268, 24.80070)
)
foreach ($pt in $busLaneCoords) {
  $combinedRaw.Add($pt)
}
$totalDistMeters += 220.0

$distKm = [math]::Round($totalDistMeters / 1000.0, 2)
if ($distKm -lt 70 -or $distKm -gt 85) {
  throw "Implausible total distance: $distKm km"
}

$simplifiedCoords = Simplify-LineString -Points $combinedRaw.ToArray() -Tolerance $Epsilon

$repoRoot = Split-Path -Parent $PSScriptRoot
$routesDir = Join-Path $repoRoot 'data\tpe-hsz\routes'
$utf8NoBom = New-Object System.Text.UTF8Encoding $false

foreach ($id in @('1822', '9003', '2011')) {
  $filePath = Join-Path $routesDir "$id.geojson"
  $existing = [System.IO.File]::ReadAllText($filePath, $utf8NoBom) | ConvertFrom-Json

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

  Write-Output ("Route {0}: dist={1} km, raw_pts={2}, rdp_pts={3}" -f $id, $distKm, $combinedRaw.Count, $simplifiedCoords.Count)
}
