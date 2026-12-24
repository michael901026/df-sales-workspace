<#
.SYNOPSIS
  Creates the 6 SharePoint lists DF Sales Workspace needs, with the exact
  column names the app reads (see CLAUDE.md and
  reference/docs/DF_Workspace_v2_Setup_Guide.docx §6).

.DESCRIPTION
  Run this ONCE, as a site owner, against the DF Workspace site. Idempotent:
  re-running it skips any list/field/index that already exists, so it's safe
  to run again after changing something below.

  Requires PowerShell 7 and the PnP.PowerShell module:
    Install-Module PnP.PowerShell -Scope CurrentUser

  PnP.PowerShell signs in through an Entra app of its own (required since
  September 2024). This is NOT the DF Sales Workspace app. If IT already has one,
  ask for its Client ID; otherwise an Entra admin creates it once with:
    Register-PnPEntraIDAppForInteractiveLogin -ApplicationName "PnP PowerShell" -Tenant <tenant>.onmicrosoft.com

.PARAMETER SiteUrl
  The SharePoint site, e.g. https://thaiunion.sharepoint.com/teams/DFWorkspace

.PARAMETER ClientId
  Client ID of the Entra app used by PnP PowerShell (see above).

.EXAMPLE
  ./scripts/create-lists.ps1 -SiteUrl "https://thaiunion.sharepoint.com/teams/DFWorkspace" -ClientId "<PnP app client id>"
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string]$SiteUrl,

  [Parameter(Mandatory = $true)]
  [string]$ClientId
)

$ErrorActionPreference = 'Stop'

if (-not (Get-Module -ListAvailable -Name PnP.PowerShell)) {
  throw "PnP.PowerShell is not installed. Run: Install-Module PnP.PowerShell -Scope CurrentUser"
}
Import-Module PnP.PowerShell

Write-Host "Connecting to $SiteUrl ..."
Connect-PnPOnline -Url $SiteUrl -Interactive -ClientId $ClientId

function New-DfList {
  param([string]$Title)
  $list = Get-PnPList -Identity $Title -ErrorAction SilentlyContinue
  if ($list) {
    Write-Host "List '$Title' already exists — skipping creation."
  } else {
    Write-Host "Creating list '$Title' ..."
    $list = New-PnPList -Title $Title -Template GenericList -OnQuickLaunch
  }
  if (-not $list.EnableVersioning) {
    Set-PnPList -Identity $Title -EnableVersioning $true | Out-Null
    Write-Host "  Versioning turned on."
  }
}

function Add-DfField {
  param(
    [string]$List,
    [string]$InternalName,
    [ValidateSet('Text', 'Note', 'Number', 'Boolean', 'DateTime')]
    [string]$Type,
    [switch]$Required
  )
  $existing = Get-PnPField -List $List -Identity $InternalName -ErrorAction SilentlyContinue
  if ($existing) {
    Write-Host "  Field '$InternalName' already exists on '$List' — skipping."
    return
  }
  Write-Host "  Adding field '$InternalName' ($Type) to '$List' ..."
  Add-PnPField -List $List -DisplayName $InternalName -InternalName $InternalName -Type $Type -Required:$Required | Out-Null
  if ($Type -eq 'Note') {
    # Plain text: rich text would wrap the app's JSON in HTML.
    Set-PnPField -List $List -Identity $InternalName -Values @{ RichText = $false } | Out-Null
  }
}

function Add-DfIndex {
  param([string]$List, [string]$InternalName)
  $field = Get-PnPField -List $List -Identity $InternalName
  if ($field.Indexed) {
    Write-Host "  '$InternalName' on '$List' is already indexed."
    return
  }
  Write-Host "  Indexing '$InternalName' on '$List' ..."
  Set-PnPField -List $List -Identity $InternalName -Values @{ Indexed = $true } | Out-Null
}

# --- DF_Rows ----------------------------------------------------------------
# One item per forecast line. Title and RowId both hold the row's id (see
# src/data/providers/sharepointProvider.ts toFields/fromItem).
New-DfList -Title 'DF_Rows'
$rowsTextFields = @(
  'RowId', 'Round', 'RoundKey', 'Region', 'Priority', 'PIC', 'Zone', 'Destination', 'Factory',
  'CustomerCode', 'Buyer', 'ShipToCode', 'ShipTo', 'Material', 'Description', 'BU', 'Species',
  'Style', 'Pkg', 'OilDigit', 'OilType', 'OilSource', 'Origin', 'RowStatus', 'MasterStatus',
  'NativeUom', 'SourceSheet', 'CreatedByName'
)
foreach ($f in $rowsTextFields) {
  Add-DfField -List 'DF_Rows' -InternalName $f -Type Text -Required:($f -eq 'RoundKey')
}
foreach ($f in @('Year', 'NW', 'Pack', 'SourceRow')) {
  Add-DfField -List 'DF_Rows' -InternalName $f -Type Number
}
# Not M01...: SharePoint takes that for a cell address and stores the column as _x004d_01.
for ($i = 1; $i -le 12; $i++) {
  Add-DfField -List 'DF_Rows' -InternalName ('Month{0:D2}' -f $i) -Type Number
}
Add-DfField -List 'DF_Rows' -InternalName 'VerifySAP' -Type Boolean
foreach ($f in @('PendingPicJSON', 'BaseJSON', 'Note')) {
  Add-DfField -List 'DF_Rows' -InternalName $f -Type Note
}
Add-DfIndex -List 'DF_Rows' -InternalName 'RowId'
Add-DfIndex -List 'DF_Rows' -InternalName 'Round'
Add-DfIndex -List 'DF_Rows' -InternalName 'RoundKey'
Add-DfIndex -List 'DF_Rows' -InternalName 'Modified' # built-in; used to poll other users' changes every 60s

# --- DF_ChangeLog -------------------------------------------------------------
New-DfList -Title 'DF_ChangeLog'
foreach ($f in @('RowId', 'ChangeType', 'Field', 'Before', 'After', 'ChangedBy', 'Round', 'Note')) {
  $type = if ($f -eq 'Note') { 'Note' } else { 'Text' }
  Add-DfField -List 'DF_ChangeLog' -InternalName $f -Type $type
}
Add-DfField -List 'DF_ChangeLog' -InternalName 'ChangedAt' -Type DateTime
Add-DfIndex -List 'DF_ChangeLog' -InternalName 'Round'
Add-DfIndex -List 'DF_ChangeLog' -InternalName 'Title' # used to avoid writing an entry twice after a lost connection

# --- DF_Materials ---------------------------------------------------------
# Title = material code.
New-DfList -Title 'DF_Materials'
foreach ($f in @('Description', 'BU', 'Species', 'Style', 'Pkg', 'OilType', 'OilDigit', 'Source')) {
  Add-DfField -List 'DF_Materials' -InternalName $f -Type Text
}
foreach ($f in @('NW', 'Pack')) {
  Add-DfField -List 'DF_Materials' -InternalName $f -Type Number
}

# --- DF_PicOverrides --------------------------------------------------------
# Title = customer code.
New-DfList -Title 'DF_PicOverrides'
Add-DfField -List 'DF_PicOverrides' -InternalName 'PIC' -Type Text

# --- DF_Users -----------------------------------------------------------------
# Title = work email (lower-cased on sign-in match by the app).
New-DfList -Title 'DF_Users'
foreach ($f in @('DisplayName', 'PICName', 'Role')) {
  Add-DfField -List 'DF_Users' -InternalName $f -Type Text
}

# --- DF_Settings ----------------------------------------------------------
# Title = key (CurrentRound, CurrentKeys, OfficialOil, Publishing:<round>). Value = JSON or plain text.
New-DfList -Title 'DF_Settings'
Add-DfField -List 'DF_Settings' -InternalName 'Value' -Type Note

Write-Host ""
Write-Host "Done. Next steps:"
Write-Host "  1. Check the indexes above were created (SharePoint caps indexed columns per list)."
Write-Host "  2. Set permissions by group: see SETUP_FOR_MICHAEL.md and CLAUDE.md."
Write-Host "  3. Fill in DF_Users (Title=email, DisplayName, PICName, Role=admin|sales|viewer)."
