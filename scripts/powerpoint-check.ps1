# Runs on a Windows machine with PowerPoint, called by powerpoint-check.sh: opens each .pptx in
# $Dir read-only, exports its slides as PNG pictures to $Dir\<deck>\SlideN.PNG and writes what
# PowerPoint laid out to $Dir\<deck>.facts.json: for each shape with text (in groups and table
# cells too), its box, autofit, wrap, insets, the fonts PowerPoint drew with, and its lines; for
# each table, its rows' heights.
param([Parameter(Mandatory = $true)][string]$Dir)
$ErrorActionPreference = "Stop"
$Dir = (Resolve-Path $Dir).Path

function Text-Facts($frame) {
  $range = $frame.TextRange
  $lines = @()
  $count = $range.Lines().Count
  for ($i = 1; $i -le $count; $i++) { $lines += $range.Lines($i, 1).Text }
  $fonts = @()
  for ($i = 1; $i -le $range.Runs().Count; $i++) {
    $font = $range.Runs($i, 1).Font
    $fonts += "$($font.Name)|$($font.Size)|$([int]($font.Bold -ne 0))|$([int]($font.Italic -ne 0))"
  }
  return [ordered]@{
    autoSize = $frame.AutoSize; wordWrap = $frame.WordWrap
    insets = @($frame.MarginLeft, $frame.MarginTop, $frame.MarginRight, $frame.MarginBottom)
    boundWidth = $range.BoundWidth; boundHeight = $range.BoundHeight
    fonts = @($fonts | Select-Object -Unique); lines = $lines
  }
}

function Shape-Facts($shape, $slide) {
  $out = @()
  if ($shape.Type -eq 6) {
    foreach ($inner in $shape.GroupItems) { $out += Shape-Facts $inner $slide }
    return $out
  }
  $box = @($shape.Left, $shape.Top, $shape.Width, $shape.Height)
  if ($shape.HasTable) {
    $table = $shape.Table
    $rows = @()
    for ($r = 1; $r -le $table.Rows.Count; $r++) { $rows += $table.Rows($r).Height }
    $out += [ordered]@{ slide = $slide; id = $shape.Id; name = $shape.Name; box = $box; rows = $rows }
    for ($r = 1; $r -le $table.Rows.Count; $r++) {
      for ($c = 1; $c -le $table.Columns.Count; $c++) {
        $frame = $table.Cell($r, $c).Shape.TextFrame2
        if (-not $frame.HasText) { continue }
        $out += [ordered]@{ slide = $slide; id = $shape.Id; name = $shape.Name; cell = @($r, $c); box = $box; text = Text-Facts $frame }
      }
    }
    return $out
  }
  if ($shape.HasTextFrame -and $shape.TextFrame2.HasText) {
    $out += [ordered]@{ slide = $slide; id = $shape.Id; name = $shape.Name; box = $box; text = Text-Facts $shape.TextFrame2 }
  }
  return $out
}

$failed = $false
$app = New-Object -ComObject PowerPoint.Application
try {
  "PowerPoint " + $app.Version
  Get-ChildItem $Dir -Filter *.pptx | ForEach-Object {
    $deck = $_.BaseName
    $file = $_.Name
    $pictures = Join-Path $Dir $deck
    try {
      $p = $app.Presentations.Open($_.FullName, -1, 0, 0)
      try {
        $p.Export($pictures, "PNG", 1280, 720)
        $facts = @()
        foreach ($slide in $p.Slides) {
          foreach ($shape in $slide.Shapes) { $facts += Shape-Facts $shape $slide.SlideIndex }
        }
        ConvertTo-Json -InputObject $facts -Depth 6 | Set-Content -Encoding UTF8 (Join-Path $Dir "$deck.facts.json")
        "${file}: opened, $($p.Slides.Count) slides"
      } finally { $p.Close() }
    } catch { "${file}: FAILED $($_.Exception.Message)"; $failed = $true }
  }
} finally { $app.Quit() }
if ($failed) { exit 1 }
