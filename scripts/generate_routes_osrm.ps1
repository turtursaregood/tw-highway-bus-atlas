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

function Build-CombinedPath {
  param(
    [array]$LegsSpec,
    [array]$AppendCoords = @(),
    [double]$ExtraMeters = 0.0
  )

  $combined = New-Object System.Collections.Generic.List[object]
  $totalDist = 0.0

  foreach ($leg in $LegsSpec) {
    $route = Get-OsrmLeg -Points $leg.points -Bearings $leg.bearings
    $totalDist += [double]$route.distance
    $coords = $route.geometry.coordinates
    for ($i = 0; $i -lt $coords.Count; $i++) {
      if ($combined.Count -gt 0 -and $i -eq 0) {
        continue
      }
      $combined.Add($coords[$i])
    }
  }

  foreach ($pt in $AppendCoords) {
    $combined.Add($pt)
  }
  $totalDist += $ExtraMeters

  $distKm = [math]::Round($totalDist / 1000.0, 2)
  if ($distKm -lt 70 -or $distKm -gt 85) {
    throw "Implausible total distance: $distKm km"
  }

  $simplified = Simplify-LineString -Points $combined.ToArray() -Tolerance $Epsilon
  return @{
    distKm     = $distKm
    rawCount   = $combined.Count
    simplified = $simplified
  }
}

function Snap-PointToPolyline {
  param(
    [double]$Lng,
    [double]$Lat,
    [object[]]$Polyline
  )

  $cosLat = [math]::Cos($Lat * [math]::PI / 180.0)
  $bestDistSq = [double]::MaxValue
  $bestLng = $Lng
  $bestLat = $Lat

  for ($i = 0; $i -lt ($Polyline.Count - 1); $i++) {
    $ax = [double]$Polyline[$i][0] * $cosLat
    $ay = [double]$Polyline[$i][1]
    $bx = [double]$Polyline[$i + 1][0] * $cosLat
    $by = [double]$Polyline[$i + 1][1]
    $px = $Lng * $cosLat
    $py = $Lat

    $dx = $bx - $ax
    $dy = $by - $ay
    $lenSq = $dx * $dx + $dy * $dy

    if ($lenSq -eq 0) {
      $projX = $ax
      $projY = $ay
    } else {
      $t = (($px - $ax) * $dx + ($py - $ay) * $dy) / $lenSq
      if ($t -lt 0) { $t = 0 }
      elseif ($t -gt 1) { $t = 1 }
      $projX = $ax + $t * $dx
      $projY = $ay + $t * $dy
    }

    $ex = $px - $projX
    $ey = $py - $projY
    $distSq = $ex * $ex + $ey * $ey
    if ($distSq -lt $bestDistSq) {
      $bestDistSq = $distSq
      $bestLng = $projX / $cosLat
      $bestLat = $projY
    }
  }

  $meters = [math]::Round([math]::Sqrt($bestDistSq) * 111320.0, 1)
  return @{
    lng    = [math]::Round($bestLng, 6)
    lat    = [math]::Round($bestLat, 6)
    meters = $meters
  }
}

# 去程（往新竹）：臺北轉運站 -> 承德路 -> 民生西路 -> 重慶北路 -> 台北交流道 -> 中山高/五楊高架 -> 新竹交流道 -> 光復路二段 -> 公園路 -> 右轉公竹路 -> 客運車專用道 -> 新竹轉運站
$southboundLegs = @(
  @{ points = '121.5177,25.0493;121.5178,25.0572'; bearings = '0,45;0,45' },
  @{ points = '121.5176,25.0574;121.5138,25.0573'; bearings = '270,45;270,45' },
  @{ points = '121.5137,25.0576;120.9918,24.7997'; bearings = '0,45;290,60' },
  @{ points = '120.9918,24.7997;120.97853,24.80230;120.97539,24.80052;120.97454,24.80166'; bearings = '' }
)
$busLaneCoords = @(
  @(120.97447, 24.80164),
  @(120.97318, 24.80087),
  @(120.97268, 24.80070)
)

# 返程（往台北）：新竹轉運站 -> 客運專用道/公竹路 -> 公園路 -> 光復路二段 -> 新竹交流道 -> 五楊高架北上 -> 台北交流道 -> 重慶北路 -> 南京西路 -> 承德路 -> 臺北轉運站
$northboundLegs = @(
  @{ points = '120.9730,24.8007;120.9785,24.8023;120.9990,24.7955'; bearings = ';60,60;120,60' },
  @{ points = '120.9990,24.7955;121.30511,25.04046;121.5145,25.0541'; bearings = '120,60;45,60;90,45' },
  @{ points = '121.5145,25.0541;121.5176,25.0540'; bearings = '90,45;90,45' },
  @{ points = '121.5177,25.0538;121.5176,25.0493'; bearings = '180,45;180,45' }
)

$sbResult = Build-CombinedPath -LegsSpec $southboundLegs -AppendCoords $busLaneCoords -ExtraMeters 220.0
$nbResult = Build-CombinedPath -LegsSpec $northboundLegs

Write-Output ("Southbound: dist={0} km, raw_pts={1}, rdp_pts={2}" -f $sbResult.distKm, $sbResult.rawCount, $sbResult.simplified.Count)
Write-Output ("Northbound: dist={0} km, raw_pts={1}, rdp_pts={2}" -f $nbResult.distKm, $nbResult.rawCount, $nbResult.simplified.Count)

$repoRoot = Split-Path -Parent $PSScriptRoot
$routesDir = Join-Path $repoRoot 'data\tpe-hsz\routes'
$utf8NoBom = New-Object System.Text.UTF8Encoding $false

foreach ($id in @('1822', '9003', '2011')) {
  $filePath = Join-Path $routesDir "$id.geojson"
  $existing = [System.IO.File]::ReadAllText($filePath, $utf8NoBom) | ConvertFrom-Json

  $props = [ordered]@{}
  foreach ($p in $existing.properties.PSObject.Properties) {
    $props[$p.Name] = $p.Value
  }
  $props['return_coordinates'] = $nbResult.simplified

  $updatedFeature = [ordered]@{
    type       = 'Feature'
    properties = $props
    geometry   = [ordered]@{
      type        = 'LineString'
      coordinates = $sbResult.simplified
    }
  }

  $jsonOut = ($updatedFeature | ConvertTo-Json -Depth 10) + "`n"
  [System.IO.File]::WriteAllText($filePath, $jsonOut, $utf8NoBom)
}

# Snap every stop in stops.json onto the exact road-snapped polyline
$stopsPath = Join-Path $repoRoot 'data\tpe-hsz\stops.json'
$stops = [System.IO.File]::ReadAllText($stopsPath, $utf8NoBom) | ConvertFrom-Json

foreach ($stop in $stops) {
  $dirs = @($stop.directions)
  $useNb = ($dirs.Count -eq 1 -and $dirs[0] -eq 'northbound')
  $targetLine = if ($useNb) { $nbResult.simplified } else { $sbResult.simplified }

  $snapped = Snap-PointToPolyline -Lng ([double]$stop.lng) -Lat ([double]$stop.lat) -Polyline $targetLine
  $stop.lat = $snapped.lat
  $stop.lng = $snapped.lng
  Write-Output ("Snap {0} ({1}): moved {2}m -> {3}, {4}" -f $stop.id, $stop.name, $snapped.meters, $snapped.lat, $snapped.lng)
}

$stopsOut = ($stops | ConvertTo-Json -Depth 10) + "`n"
[System.IO.File]::WriteAllText($stopsPath, $stopsOut, $utf8NoBom)
