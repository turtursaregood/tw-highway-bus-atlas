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

  Start-Sleep -Milliseconds 150
  $resp = Invoke-RestMethod -Uri $url -Headers @{ 'User-Agent' = 'tw-highway-bus-atlas/1.0' }
  if ($resp.code -ne 'Ok' -or -not $resp.routes -or $resp.routes.Count -eq 0) {
    throw "OSRM leg failed ($Points): $($resp.code)"
  }

  return $resp.routes[0]
}

function Build-CombinedPath {
  param(
    [array]$LegsSpec,
    [array]$PrependCoords = @(),
    [array]$AppendCoords = @(),
    [double]$ExtraMeters = 0.0,
    [double]$MinKm = 60.0,
    [double]$MaxKm = 115.0
  )

  $combined = New-Object System.Collections.Generic.List[object]
  $totalDist = 0.0

  foreach ($pt in $PrependCoords) {
    $combined.Add($pt)
  }

  foreach ($leg in $LegsSpec) {
    if ($leg.ContainsKey('coords')) {
      $coords = $leg.coords
      if ($leg.ContainsKey('meters')) {
        $totalDist += [double]$leg.meters
      }
      for ($i = 0; $i -lt $coords.Count; $i++) {
        $combined.Add($coords[$i])
      }
      continue
    }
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
  if ($distKm -lt $MinKm -or $distKm -gt $MaxKm) {
    throw "Implausible total distance: $distKm km (expected $MinKm..$MaxKm km)"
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

# =====================================================================
# Shared reusable segments
# =====================================================================

# 新竹轉運站客運專用道（去程進入／返程離開）
$busLaneInCoords = @(
  @(120.97447, 24.80164),
  @(120.97318, 24.80087),
  @(120.97268, 24.80070)
)
$busLaneOutCoords = @(
  @(120.97268, 24.80070),
  @(120.97318, 24.80087),
  @(120.97447, 24.80164)
)

# 臺北轉運站去程市區段：臺北轉運站大樓月台 -> 出站通道 -> 承德路一段/二段 -> 民生西路 -> 重慶北路
$tpeStationOutLegs = @(
  @{
    coords = @(
      @(121.51866, 25.04879),
      @(121.51823, 25.04886),
      @(121.51800, 25.04874),
      @(121.51747, 25.04874),
      @(121.51663, 25.04888),
      @(121.51655, 25.04885),
      @(121.51676, 25.04965),
      @(121.51707, 25.05078)
    )
    meters = 450.0
  },
  @{ points = '121.51713,25.05087;121.5178,25.0572'; bearings = '0,45;0,45' },
  @{ points = '121.5176,25.0574;121.5138,25.0573'; bearings = '270,45;270,45' }
)

$tpeSouthExitCoords = @(
  @(121.51866, 25.04879),
  @(121.51823, 25.04886),
  @(121.51800, 25.04874),
  @(121.51747, 25.04874),
  @(121.51663, 25.04888),
  @(121.51655, 25.04885)
)
$tpeSouthEntryCoords = @(
  @(121.51695, 25.05091),
  @(121.51677, 25.04999),
  @(121.51675, 25.04969),
  @(121.51676, 25.04965),
  @(121.51699, 25.04960),
  @(121.51768, 25.04950),
  @(121.51824, 25.04937),
  @(121.51869, 25.04930),
  @(121.51889, 25.04924),
  @(121.51882, 25.04883),
  @(121.51866, 25.04879)
)

# 臺北轉運站返程市區段：重慶北路 -> 南京西路 -> 承德路一段 -> 進站通道 -> 臺北轉運站大樓月台
$tpeStationInLegs = @(
  @{ points = '121.5143,25.0541;121.5162,25.0535;121.51695,25.05091'; bearings = '180,60;90,45;180,60' },
  @{
    coords = $tpeSouthEntryCoords
    meters = 420.0
  }
)

# 陽明交大光復校區南大門（2011C 停靠站位 24.786509, 120.994731，原地迴轉折返新安路）
$nycuSouthTurnaroundLeg = @{
  coords = @(
    @(120.994731, 24.786509),
    @(120.995296, 24.786503),
    @(120.995322, 24.785380),
    @(120.993927, 24.784834),
    @(120.993279, 24.784296),
    @(120.993821, 24.783860)
  )
  meters = 480.0
}

# 新竹市區去程段：光復路二段(馬偕) -> 公園站 -> 公竹公園路口右轉 -> 公竹路客運專用道口
$hszCityInLeg = @{
  points   = '120.9918,24.7997;120.97853,24.80230;120.97539,24.80052;120.97454,24.80166'
  bearings = ''
}

# 新竹市區返程段：公竹路客運專用道口 -> 公竹公園路口左轉 -> 公園站 -> 光復路二段(清大/陽明交大)
$hszCityOutLeg = @{
  points   = '120.97454,24.80166;120.97539,24.80052;120.97853,24.80230;120.9990,24.7955'
  bearings = ';;60,60;120,60'
}

# =====================================================================
# 1. 主線走廊：1822 / 9003 / 2011（臺北轉運站 <-> 國1五楊 <-> 新竹轉運站）
# =====================================================================
Write-Output 'Building mainline (1822 / 9003 / 2011)...'
$mainSb = Build-CombinedPath -LegsSpec (
  $tpeStationOutLegs + @(
    @{ points = '121.5137,25.0576;120.9918,24.7997'; bearings = '0,45;290,60' },
    $hszCityInLeg
  )
) -AppendCoords $busLaneInCoords -ExtraMeters 220.0 -MinKm 70 -MaxKm 85

$mainNb = Build-CombinedPath -LegsSpec (
  @(
    $hszCityOutLeg,
    @{ points = '120.9990,24.7955;121.30511,25.04046;121.5143,25.0541'; bearings = '120,60;45,60;180,60' }
  ) + $tpeStationInLegs
) -PrependCoords $busLaneOutCoords -ExtraMeters 220.0 -MinKm 70 -MaxKm 85

Write-Output ("  Mainline SB: {0} km ({1} pts) | NB: {2} km ({3} pts)" -f $mainSb.distKm, $mainSb.simplified.Count, $mainNb.distKm, $mainNb.simplified.Count)

# =====================================================================
# 2. 香山支線：1822A / 2011B（臺北轉運站 <-> 國1五楊/國3茄苳 <-> 中華/玄奘/元培）
# =====================================================================
Write-Output 'Building Xiangshan branch (1822A / 2011B)...'
$xsSb = Build-CombinedPath -LegsSpec (
  $tpeStationOutLegs + @(
    @{ points = '121.5137,25.0576;121.5139,25.0750;120.9529,24.7555;120.94415,24.7749;120.94075,24.77661'; bearings = '0,45;0,45;;;' }
  )
) -MinKm 75 -MaxKm 100

$xsNb = Build-CombinedPath -LegsSpec (
  @(
    @{ points = '120.94075,24.77661;120.94415,24.7749;120.9529,24.7555;121.30511,25.04046;121.5143,25.0541'; bearings = ';;;45,60;180,60' }
  ) + $tpeStationInLegs
) -MinKm 75 -MaxKm 100

Write-Output ("  Xiangshan SB: {0} km ({1} pts) | NB: {2} km ({3} pts)" -f $xsSb.distKm, $xsSb.simplified.Count, $xsNb.distKm, $xsNb.simplified.Count)

# =====================================================================
# 3. 2011C 支線（臺北轉運站 <-> 國1 <-> 陽明交大南大門原地迴轉 <-> 香山轉運站/玄奘/元培）
# =====================================================================
Write-Output 'Building 2011C (via NYCU South Gate U-turn -> Xiangshan)...'
$r2011cSb = Build-CombinedPath -LegsSpec (
  $tpeStationOutLegs + @(
    @{ points = '121.5137,25.0576;120.994731,24.786509'; bearings = '0,45;' },
    $nycuSouthTurnaroundLeg,
    @{ points = '120.9955,24.7840;120.9529,24.7555;120.94415,24.7749;120.94075,24.77661'; bearings = '90,60;;;' }
  )
) -MinKm 75 -MaxKm 105

$r2011cNb = Build-CombinedPath -LegsSpec (
  @(
    @{ points = '120.94075,24.77661;120.94415,24.7749;120.9529,24.7555;120.994731,24.786509'; bearings = '' },
    $nycuSouthTurnaroundLeg,
    @{ points = '120.9955,24.7840;121.30511,25.04046;121.5143,25.0541'; bearings = '90,60;45,60;180,60' }
  ) + $tpeStationInLegs
) -MinKm 75 -MaxKm 105

Write-Output ("  2011C SB: {0} km ({1} pts) | NB: {2} km ({3} pts)" -f $r2011cSb.distKm, $r2011cSb.simplified.Count, $r2011cNb.distKm, $r2011cNb.simplified.Count)

# =====================================================================
# 4. 1728 亞聯客運（仁愛敦化 <-> 公館/景美/大坪林/中央新村 <-> 國3 <-> 龍潭 <-> 竹科 <-> 新竹轉運站）
# =====================================================================
Write-Output 'Building 1728 (Yalan Bus via Freeway 3 & Longtan)...'
$r1728Sb = Build-CombinedPath -LegsSpec @(
  @{ points = '121.54737,25.03800;121.5329,25.0315;121.53383,25.01507;121.54111,24.99332;121.54109,24.98367;121.5290,24.9722;121.21998,24.86757;121.22175,24.85650;121.00561,24.77975;120.9918,24.7997'; bearings = ';180,45;150,60;180,60;180,60;225,60;;;;' },
  $hszCityInLeg
) -AppendCoords $busLaneInCoords -ExtraMeters 220.0 -MinKm 70 -MaxKm 105

$r1728Nb = Build-CombinedPath -LegsSpec @(
  $hszCityOutLeg,
  @{ points = '120.9990,24.7955;121.00561,24.77975;121.22175,24.85650;121.21998,24.86757;121.5290,24.9722;121.54109,24.98367;121.54111,24.99332;121.53383,25.01507;121.5331,25.0315;121.54737,25.03800'; bearings = '120,60;;;;45,60;0,60;0,60;330,60;0,45;' }
) -PrependCoords $busLaneOutCoords -ExtraMeters 220.0 -MinKm 70 -MaxKm 105

Write-Output ("  1728 SB: {0} km ({1} pts) | NB: {2} km ({3} pts)" -f $r1728Sb.distKm, $r1728Sb.simplified.Count, $r1728Nb.distKm, $r1728Nb.simplified.Count)

# =====================================================================
# 5. 5500 建明／首都客運（歷史停駛：市府轉運站 <-> 基隆路出口/忠孝東路/松江路 <-> 圓山交流道/國1 <-> 新竹轉運站）
# =====================================================================
Write-Output 'Building 5500 (Historical: City Hall Keelung Rd Exit -> Zhongxiao E -> Songjiang -> Hsinchu)...'
$cityHallOutCoords = @(
  @(121.56518, 25.04055),
  @(121.56512, 25.04070),
  @(121.56495, 25.04075),
  @(121.56468, 25.04070),
  @(121.56454, 25.04057),
  @(121.56435, 25.04057),
  @(121.56454, 25.04090),
  @(121.56465, 25.04120)
)
$cityHallInCoords = @(
  @(121.56458, 25.04110),
  @(121.56440, 25.04041),
  @(121.56486, 25.04031),
  @(121.56513, 25.04043),
  @(121.56518, 25.04055)
)

$r5500Sb = Build-CombinedPath -LegsSpec @(
  @{ points = '121.56439,25.04120;121.54412,25.04173;121.5331,25.0580'; bearings = '270,45;270,60;0,45' },
  @{ points = '121.5331,25.0580;120.9918,24.7997'; bearings = '0,60;290,60' },
  $hszCityInLeg
) -PrependCoords $cityHallOutCoords -AppendCoords $busLaneInCoords -ExtraMeters 370.0 -MinKm 70 -MaxKm 95

$r5500Nb = Build-CombinedPath -LegsSpec @(
  $hszCityOutLeg,
  @{ points = '120.9990,24.7955;121.5331,25.0580'; bearings = '120,60;180,60' },
  @{ points = '121.5331,25.0580;121.54412,25.04173;121.56434,25.04111'; bearings = '180,45;90,60;90,60' }
) -PrependCoords $busLaneOutCoords -AppendCoords $cityHallInCoords -ExtraMeters 370.0 -MinKm 70 -MaxKm 95

Write-Output ("  5500 SB: {0} km ({1} pts) | NB: {2} km ({3} pts)" -f $r5500Sb.distKm, $r5500Sb.simplified.Count, $r5500Nb.distKm, $r5500Nb.simplified.Count)

# =====================================================================
# 6. 1653 統聯客運（歷史停駛：板橋轉運站 <-> 中和站 <-> 國3 <-> 龍潭舊站 <-> 芎林 <-> 竹北 <-> 陽明交大 <-> 科技生活館）
# =====================================================================
Write-Output 'Building 1653 (Historical Ubus: Banqiao -> Zhonghe -> Longtan Old -> Qionglin -> Zhubei -> NYCU -> HSP)...'
$r1653Sb = Build-CombinedPath -LegsSpec @(
  @{ points = '121.46346,25.01489;121.4855,25.0015;121.21614,24.86390;121.0850,24.7689;121.0127,24.8268;121.00080,24.79374;121.00561,24.77975'; bearings = ';160,60;;295,60;270,60;;' }
) -MinKm 65 -MaxKm 115

$r1653Nb = Build-CombinedPath -LegsSpec @(
  @{ points = '121.00561,24.77975;121.00080,24.79374;121.0127,24.8268;121.0850,24.7689;121.21614,24.86390;121.4855,25.0015;121.46346,25.01489'; bearings = ';;90,60;115,60;;340,60;' }
) -MinKm 65 -MaxKm 115

Write-Output ("  1653 SB: {0} km ({1} pts) | NB: {2} km ({3} pts)" -f $r1653Sb.distKm, $r1653Sb.simplified.Count, $r1653Nb.distKm, $r1653Nb.simplified.Count)

# =====================================================================
# 7. 3777 阿羅哈客運（歷史停駛：板橋轉運站 <-> 中和站 <-> 國3/新竹系統/國1 <-> 光復路 <-> 新竹轉運站）
# =====================================================================
Write-Output 'Building 3777 (Historical Aloha: Banqiao -> Zhonghe -> Freeway 3 -> Hsinchu)...'
$r3777Sb = Build-CombinedPath -LegsSpec @(
  @{ points = '121.46346,25.01489;121.4855,25.0015;120.9918,24.7997'; bearings = ';160,60;290,60' },
  $hszCityInLeg
) -AppendCoords $busLaneInCoords -ExtraMeters 220.0 -MinKm 65 -MaxKm 95

$r3777Nb = Build-CombinedPath -LegsSpec @(
  $hszCityOutLeg,
  @{ points = '120.9990,24.7955;121.4855,25.0015;121.46346,25.01489'; bearings = '120,60;340,60;' }
) -PrependCoords $busLaneOutCoords -ExtraMeters 220.0 -MinKm 65 -MaxKm 95

Write-Output ("  3777 SB: {0} km ({1} pts) | NB: {2} km ({3} pts)" -f $r3777Sb.distKm, $r3777Sb.simplified.Count, $r3777Nb.distKm, $r3777Nb.simplified.Count)

# =====================================================================
# 8. 2011A 豪泰客運（歷史經東光路／新竹監理站支線）
# =====================================================================
Write-Output 'Building 2011A (Historical: Taipei -> Dongguang Overpass -> DMV -> Hsinchu)...'
$r2011aSb = Build-CombinedPath -LegsSpec (
  $tpeStationOutLegs + @(
    @{ points = '121.5137,25.0576;120.9918,24.7997'; bearings = '0,45;290,60' },
    @{ points = '120.9918,24.7997;120.98634,24.80133;120.9872,24.8045;120.98349,24.81133;120.97539,24.80052;120.97454,24.80166'; bearings = '' }
  )
) -AppendCoords $busLaneInCoords -ExtraMeters 220.0 -MinKm 70 -MaxKm 90

$r2011aNb = Build-CombinedPath -LegsSpec (
  @(
    @{ points = '120.97454,24.80166;120.97539,24.80052;120.9788,24.8065;120.98349,24.81133;120.9872,24.8045;120.9990,24.7955'; bearings = ';;;;;120,60' },
    @{ points = '120.9990,24.7955;121.30511,25.04046;121.5143,25.0541'; bearings = '120,60;45,60;180,60' }
  ) + $tpeStationInLegs
) -PrependCoords $busLaneOutCoords -ExtraMeters 220.0 -MinKm 70 -MaxKm 90

Write-Output ("  2011A SB: {0} km ({1} pts) | NB: {2} km ({3} pts)" -f $r2011aSb.distKm, $r2011aSb.simplified.Count, $r2011aNb.distKm, $r2011aNb.simplified.Count)

# =====================================================================
# 9. 1820 / 1820A / 1821 國光客運（臺北－西門/萬華/板橋－國3－龍潭/關西－竹東）
# =====================================================================
Write-Output 'Building 1820 / 1820A / 1821 (Taipei - Longtan - Guanxi - Zhudong)...'
$r1820Sb = Build-CombinedPath -LegsSpec @(
  @{ points = '121.51639,25.04888;121.5082,25.0422;121.5003,25.0332;121.46346,25.01489;121.22175,24.85650;121.1648,24.8025;121.0850,24.7689;121.08892,24.73301;121.09588,24.72297;121.09917,24.72826'; bearings = '' }
) -PrependCoords $tpeSouthExitCoords -ExtraMeters 260.0 -MinKm 65 -MaxKm 110

$r1820Nb = Build-CombinedPath -LegsSpec @(
  @{ points = '121.09917,24.72826;121.09588,24.72297;121.08892,24.73301;121.0850,24.7689;121.1648,24.8025;121.22175,24.85650;121.46346,25.01489;121.5003,25.0332;121.5082,25.0422;121.51695,25.05091'; bearings = '' }
) -AppendCoords $tpeSouthEntryCoords -ExtraMeters 420.0 -MinKm 65 -MaxKm 110

$r1820aSb = Build-CombinedPath -LegsSpec @(
  @{ points = '121.51639,25.04888;121.5082,25.0422;121.5003,25.0332;121.46346,25.01489;121.22175,24.85650;121.1648,24.8025;121.17575,24.79242;121.0850,24.7689;121.08892,24.73301;121.09588,24.72297;121.09917,24.72826'; bearings = '' }
) -PrependCoords $tpeSouthExitCoords -ExtraMeters 260.0 -MinKm 65 -MaxKm 115

$r1820aNb = Build-CombinedPath -LegsSpec @(
  @{ points = '121.09917,24.72826;121.09588,24.72297;121.08892,24.73301;121.0850,24.7689;121.17575,24.79242;121.1648,24.8025;121.22175,24.85650;121.46346,25.01489;121.5003,25.0332;121.5082,25.0422;121.51695,25.05091'; bearings = '' }
) -AppendCoords $tpeSouthEntryCoords -ExtraMeters 420.0 -MinKm 65 -MaxKm 115

$r1821Sb = Build-CombinedPath -LegsSpec @(
  @{ points = '121.51639,25.04888;121.5082,25.0422;121.5003,25.0332;121.46346,25.01489;121.26750,24.88345;121.21614,24.86390;121.22175,24.85650;121.1648,24.8025;121.0850,24.7689;121.08892,24.73301;121.09588,24.72297;121.09917,24.72826'; bearings = '' }
) -PrependCoords $tpeSouthExitCoords -ExtraMeters 260.0 -MinKm 70 -MaxKm 120

$r1821Nb = Build-CombinedPath -LegsSpec @(
  @{ points = '121.09917,24.72826;121.09588,24.72297;121.08892,24.73301;121.0850,24.7689;121.1648,24.8025;121.22175,24.85650;121.21614,24.86390;121.26750,24.88345;121.46346,25.01489;121.5003,25.0332;121.5082,25.0422;121.51695,25.05091'; bearings = '' }
) -AppendCoords $tpeSouthEntryCoords -ExtraMeters 420.0 -MinKm 70 -MaxKm 120

Write-Output ("  1820 SB: {0} km ({1} pts) | NB: {2} km ({3} pts)" -f $r1820Sb.distKm, $r1820Sb.simplified.Count, $r1820Nb.distKm, $r1820Nb.simplified.Count)
Write-Output ("  1820A SB: {0} km ({1} pts) | NB: {2} km ({3} pts)" -f $r1820aSb.distKm, $r1820aSb.simplified.Count, $r1820aNb.distKm, $r1820aNb.simplified.Count)
Write-Output ("  1821 SB: {0} km ({1} pts) | NB: {2} km ({3} pts)" -f $r1821Sb.distKm, $r1821Sb.simplified.Count, $r1821Nb.distKm, $r1821Nb.simplified.Count)

# =====================================================================
# Write all 10 route GeoJSON files
# =====================================================================
$repoRoot = Split-Path -Parent $PSScriptRoot
$routesDir = Join-Path $repoRoot 'data\tpe-hsz\routes'
$utf8NoBom = New-Object System.Text.UTF8Encoding $false

$routeDefs = @(
  @{
    id          = '1822'
    name        = '1822 台北－新竹'
    operator    = '國光客運'
    status      = 'active'
    start_year  = 1990
    end_year    = $null
    color       = '#2563eb'
    description = '國光客運經典北竹國道路線，經臺北轉運站、重慶北路、國道一號（五楊高架）、陽明交大、清大至新竹轉運站。'
    sb          = $mainSb.simplified
    nb          = $mainNb.simplified
  },
  @{
    id          = '1822A'
    name        = '1822A 台北－新竹（經中華大學）'
    operator    = '國光客運'
    status      = 'active'
    start_year  = 2013
    end_year    = $null
    color       = '#2563eb'
    description = '國光客運 1822 支線，經國道一號轉國道三號茄苳交流道，服務香山轉運站（中華大學）、玄奘大學與元培大學。'
    sb          = $xsSb.simplified
    nb          = $xsNb.simplified
  },
  @{
    id          = '9003'
    name        = '9003 台北－新竹'
    operator    = '三重／新竹客運'
    status      = 'active'
    start_year  = 2002
    end_year    = $null
    color       = '#16a34a'
    description = '聯營高頻路線，由臺北轉運站出發，經重慶北路、國道一號（五楊高架）、清大站直達新竹轉運站。'
    sb          = $mainSb.simplified
    nb          = $mainNb.simplified
  },
  @{
    id          = '2011'
    name        = '2011 台北－新竹'
    operator    = '豪泰客運'
    status      = 'active'
    start_year  = 2001
    end_year    = $null
    color       = '#ea580c'
    description = '豪泰客運主力路線，提供密集班次往返臺北轉運站、重慶北路、陽明交大、清大與新竹轉運站。'
    sb          = $mainSb.simplified
    nb          = $mainNb.simplified
  },
  @{
    id          = '2011B'
    name        = '2011B 香山－台北（經茄苳交流道）'
    operator    = '豪泰客運'
    status      = 'active'
    start_year  = 2015
    end_year    = $null
    color       = '#ea580c'
    description = '豪泰客運 2011 固定班次支線，經國道三號茄苳交流道直達香山轉運站（中華大學）、玄奘大學與元培大學（主要為香山往台北北上班次，不繞經陽明交大南大門）。'
    sb          = $xsSb.simplified
    nb          = $xsNb.simplified
  },
  @{
    id          = '2011C'
    name        = '2011C 台北－香山（經陽明交大南大門）'
    operator    = '豪泰客運'
    status      = 'active'
    start_year  = 2016
    end_year    = $null
    color       = '#ea580c'
    description = '豪泰客運 2011 校園支線，由臺北轉運站出發經國道一號繞駛陽明交大光復校區南大門，續往香山轉運站（中華大學）、玄奘大學與元培大學。'
    sb          = $r2011cSb.simplified
    nb          = $r2011cNb.simplified
  },
  @{
    id          = '1728'
    name        = '1728 台北－龍潭－新竹'
    operator    = '亞聯客運'
    status      = 'active'
    start_year  = 2000
    end_year    = $null
    color       = '#0d9488'
    description = '北竹走廊唯一全程主走國道三號之現役國道路線，串聯仁愛敦化、公館、景美、新店大坪林、中央新村、龍潭轉運站、竹科科技生活館與新竹轉運站。'
    sb          = $r1728Sb.simplified
    nb          = $r1728Nb.simplified
  },
  @{
    id          = '5500'
    name        = '5500 台北－新竹（歷史停駛）'
    operator    = '建明客運（後期首都代駛）'
    status      = 'discontinued'
    start_year  = 1997
    end_year    = 2020
    color       = '#9333ea'
    description = '建明客運（飛狗巴士）1997 年闢駛、2017 年改由首都客運代駛並於 2020 年 5 月停駛。台北端行經市府轉運站、忠孝東路（忠孝復興）、松江路（行天宮）由圓山交流道上國道一號往返新竹轉運站。'
    sb          = $r5500Sb.simplified
    nb          = $r5500Nb.simplified
  },
  @{
    id          = '1653'
    name        = '1653 板橋－國道3號－竹科（歷史停駛）'
    operator    = '統聯客運'
    status      = 'discontinued'
    start_year  = 2004
    end_year    = 2015
    color       = '#dc2626'
    description = '統聯客運曾經營之新北－竹科國道路線，由板橋轉運站出發經中和站、國道三號、龍潭站直達新竹科學園區科技生活館，已於 2015 年停駛。'
    sb          = $r1653Sb.simplified
    nb          = $r1653Nb.simplified
  },
  @{
    id          = '3777'
    name        = '3777 板橋－新竹（歷史停駛）'
    operator    = '阿羅哈客運'
    status      = 'discontinued'
    start_year  = 2005
    end_year    = 2020
    color       = '#db2777'
    description = '阿羅哈客運曾經營之板橋－新竹國道路線，由板橋轉運站出發經中和站、國道三號轉國道一號新竹交流道、陽明交大、清大至新竹轉運站，已於 2020 年 7 月停駛。'
    sb          = $r3777Sb.simplified
    nb          = $r3777Nb.simplified
  },
  @{
    id          = '2011A'
    name        = '2011A 台北－新竹（經東光路／監理站，歷史）'
    operator    = '豪泰客運'
    status      = 'discontinued'
    start_year  = 2001
    end_year    = 2016
    color       = '#ea580c'
    description = '豪泰客運 2011 早期市區支線，下新竹交流道後經東光路、自由路新竹監理站與民族路進入新竹站，新竹轉運站啟用後多已併入 2011 主線。'
    sb          = $r2011aSb.simplified
    nb          = $r2011aNb.simplified
  },
  @{
    id          = '1820'
    name        = '1820 台北－龍潭－關西－竹東'
    operator    = '國光客運'
    status      = 'active'
    start_year  = 1995
    end_year    = $null
    color       = '#0891b2'
    description = '國光客運往返臺北與新竹縣竹東之國道三號幹線，經西門、萬華、板橋轉運站、龍潭、關西交流道、芎林至竹東站。'
    sb          = $r1820Sb.simplified
    nb          = $r1820Nb.simplified
  },
  @{
    id          = '1820A'
    name        = '1820A 台北－竹東（經關西市區）'
    operator    = '國光客運'
    status      = 'active'
    start_year  = 2008
    end_year    = $null
    color       = '#0891b2'
    description = '國光客運 1820 繞駛支線，行經關西交流道後繞入關西市區（關西鎮公所）再經芎林往返竹東站。'
    sb          = $r1820aSb.simplified
    nb          = $r1820aNb.simplified
  },
  @{
    id          = '1821'
    name        = '1821 台北－員樹林－竹東'
    operator    = '國光客運'
    status      = 'active'
    start_year  = 1998
    end_year    = $null
    color       = '#4f46e5'
    description = '國光客運臺北－竹東另一條幹線，於大溪交流道下高速公路繞經桃園大溪員樹林後再接龍潭、關西、芎林至竹東站。'
    sb          = $r1821Sb.simplified
    nb          = $r1821Nb.simplified
  }
)

# Car routing skips bus lanes and terminal detours. Replace only the sections
# between verified anchors, and fail before writing files if OSRM has drifted.
function Find-RouteAnchor {
  param([array]$Line, [array]$Point)
  $best = [double]::PositiveInfinity
  $index = -1
  for ($i = 0; $i -lt $Line.Count; $i++) {
    $dx = ($Line[$i][0] - $Point[0]) * 101000
    $dy = ($Line[$i][1] - $Point[1]) * 111320
    $distanceSq = $dx * $dx + $dy * $dy
    if ($distanceSq -lt $best) {
      $best = $distanceSq
      $index = $i
    }
  }
  if ($best -gt 50 * 50) { throw "Route anchor not found within 50m: $Point" }
  return $index
}

$sections = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'route_sections.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$routesById = @{}
foreach ($rd in $routeDefs) {
  $routesById[$rd.id] = $rd
}
foreach ($section in $sections) {
  foreach ($id in $section.routes) {
    $rd = $routesById[$id]
    $dir = $section.direction
    $line = $rd[$dir]
    $first = if ($null -eq $section.from) { 0 } else { Find-RouteAnchor $line $section.from }
    $last = if ($null -eq $section.to) { $line.Count - 1 } else { Find-RouteAnchor $line $section.to }
    if ($last -le $first) { throw "Invalid anchor order: $id $($section.name)" }
    $rd[$dir] = @($line | Select-Object -First $first) + $section.coordinates + @($line | Select-Object -Skip ($last + 1))
  }
}

foreach ($rd in $routeDefs) {
  $filePath = Join-Path $routesDir "$($rd.id).geojson"

  $feature = [ordered]@{
    type       = 'Feature'
    properties = [ordered]@{
      id                 = $rd.id
      name               = $rd.name
      operator           = $rd.operator
      status             = $rd.status
      start_year         = $rd.start_year
      end_year           = $rd.end_year
      color              = $rd.color
      description        = $rd.description
      return_coordinates = $rd.nb
    }
    geometry   = [ordered]@{
      type        = 'LineString'
      coordinates = $rd.sb
    }
  }

  $jsonOut = ($feature | ConvertTo-Json -Depth 10) + "`n"
  [System.IO.File]::WriteAllText($filePath, $jsonOut, $utf8NoBom)
}

# =====================================================================
# Snap every stop in stops.json onto a matching route's road-snapped polyline
# =====================================================================
$stopsPath = Join-Path $repoRoot 'data\tpe-hsz\stops.json'
$stops = [System.IO.File]::ReadAllText($stopsPath, $utf8NoBom) | ConvertFrom-Json

foreach ($stop in $stops) {
  # Surveyed stop positions need not lie on the road centreline.
  if ($stop.fixedPosition) { continue }
  $dirs = @($stop.directions)
  $useNb = ($dirs.Count -eq 1 -and $dirs[0] -eq 'northbound')
  $firstRouteId = $stop.routes[0]
  $rd = $routesById[$firstRouteId]
  if (-not $rd) {
    throw "Stop $($stop.id) references unknown route $firstRouteId"
  }
  $targetLine = if ($useNb) { $rd.nb } else { $rd.sb }

  $snapped = Snap-PointToPolyline -Lng ([double]$stop.lng) -Lat ([double]$stop.lat) -Polyline $targetLine
  $stop.lat = $snapped.lat
  $stop.lng = $snapped.lng
  Write-Output ("Snap {0} ({1}) via {2}: moved {3}m -> {4}, {5}" -f $stop.id, $stop.name, $firstRouteId, $snapped.meters, $snapped.lat, $snapped.lng)
}

$stopsOut = ($stops | ConvertTo-Json -Depth 10) + "`n"
[System.IO.File]::WriteAllText($stopsPath, $stopsOut, $utf8NoBom)
Write-Output ("Done! All {0} routes generated and {1} stops snapped." -f $routeDefs.Count, $stops.Count)
