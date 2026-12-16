<#
  icon-helper.ps1: writes 256 px PNG icons (with alpha) for a list of shell items.

  Input: -ListPath <file.json> containing [{ "id": "...", "target": "<parsing name>", "out": "<png path>" }]
         target is anything SHCreateItemFromParsingName accepts: a file/folder path, a .lnk/.url,
         "shell:AppsFolder\<AppID>", or "::{CLSID}" (Recycle Bin).
  Output: one JSON line per item on stdout: {"id":"...","ok":true} or {"id":"...","ok":false,"error":"..."}

  Run by src/main/items/icons.js via: powershell -NoProfile -STA -ExecutionPolicy Bypass -EncodedCommand ...
  Manual test on Windows:
    '[{"id":"t","target":"C:\\Windows\\notepad.exe","out":"C:\\Temp\\t.png"}]' | Set-Content C:\Temp\req.json
    powershell -STA -ExecutionPolicy Bypass -File .\icon-helper.ps1 -ListPath C:\Temp\req.json
#>
param(
  [Parameter(Mandatory = $true)][string]$ListPath,
  [int]$Size = 256
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Drawing

if (-not ('ReviseLab.IconHelper' -as [type])) {
  Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;

namespace ReviseLab {
  [StructLayout(LayoutKind.Sequential)]
  public struct SIZE { public int cx; public int cy; }

  [ComImport]
  [Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b")]
  [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IShellItemImageFactory {
    [PreserveSig]
    int GetImage([In] SIZE size, [In] int flags, [Out] out IntPtr phbm);
  }

  public static class IconHelper {
    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = true)]
    private static extern int SHCreateItemFromParsingName(
      [MarshalAs(UnmanagedType.LPWStr)] string pszPath, IntPtr pbc, [In] ref Guid riid,
      [Out, MarshalAs(UnmanagedType.Interface)] out IShellItemImageFactory ppv);

    [DllImport("gdi32.dll")]
    private static extern bool DeleteObject(IntPtr hObject);

    private const int SIIGBF_RESIZETOFIT = 0x0;
    private const int SIIGBF_BIGGERSIZEOK = 0x1;
    private const int SIIGBF_ICONONLY = 0x4;

    public static void Save(string parsingName, string outPath, int size) {
      Guid iid = new Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b");
      IShellItemImageFactory factory;
      int hr = SHCreateItemFromParsingName(parsingName, IntPtr.Zero, ref iid, out factory);
      if (hr != 0 || factory == null) throw new COMException("SHCreateItemFromParsingName failed (0x" + hr.ToString("X8") + ")", hr);
      IntPtr hbm = IntPtr.Zero;
      try {
        SIZE sz; sz.cx = size; sz.cy = size;
        hr = factory.GetImage(sz, SIIGBF_BIGGERSIZEOK, out hbm);
        if (hr != 0 || hbm == IntPtr.Zero) hr = factory.GetImage(sz, SIIGBF_BIGGERSIZEOK | SIIGBF_ICONONLY, out hbm);
        if (hr != 0 || hbm == IntPtr.Zero) throw new COMException("IShellItemImageFactory.GetImage failed (0x" + hr.ToString("X8") + ")", hr);
        using (Bitmap argb = ToArgb(hbm))
        using (Bitmap fitted = Fit(argb, size)) {
          string dir = Path.GetDirectoryName(outPath);
          if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
          string tmp = outPath + ".tmp";
          fitted.Save(tmp, ImageFormat.Png);
          if (File.Exists(outPath)) File.Delete(outPath);
          File.Move(tmp, outPath);
        }
      } finally {
        if (hbm != IntPtr.Zero) DeleteObject(hbm);
        Marshal.ReleaseComObject(factory);
      }
    }

    // Image.FromHbitmap drops alpha (reports 32bppRgb) but keeps the 4th byte in memory,
    // so copy the raw bytes into a real ARGB bitmap.
    private static Bitmap ToArgb(IntPtr hbm) {
      using (Bitmap src = Image.FromHbitmap(hbm)) {
        int w = src.Width, h = src.Height;
        Rectangle r = new Rectangle(0, 0, w, h);
        Bitmap dst = new Bitmap(w, h, PixelFormat.Format32bppArgb);
        if (Image.GetPixelFormatSize(src.PixelFormat) < 32) {
          using (Graphics g = Graphics.FromImage(dst)) g.DrawImage(src, r);
          return dst;
        }
        BitmapData sd = src.LockBits(r, ImageLockMode.ReadOnly, src.PixelFormat);
        BitmapData dd = dst.LockBits(r, ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);
        try {
          int row = w * 4;
          byte[] buf = new byte[row * h];
          for (int y = 0; y < h; y++) Marshal.Copy(IntPtr.Add(sd.Scan0, y * sd.Stride), buf, y * row, row);

          bool anyAlpha = false, straight = false;
          for (int i = 0; i < buf.Length; i += 4) {
            byte a = buf[i + 3];
            if (a != 0) anyAlpha = true;
            if (a < 255 && (buf[i] > a || buf[i + 1] > a || buf[i + 2] > a)) straight = true;
          }
          if (!anyAlpha) {
            // No alpha channel at all: the image is opaque.
            for (int i = 3; i < buf.Length; i += 4) buf[i] = 255;
          } else if (!straight) {
            // Shell bitmaps are usually premultiplied: undo it so edges are not dark.
            for (int i = 0; i < buf.Length; i += 4) {
              int a = buf[i + 3];
              if (a == 0 || a == 255) continue;
              buf[i] = (byte)Math.Min(255, buf[i] * 255 / a);
              buf[i + 1] = (byte)Math.Min(255, buf[i + 1] * 255 / a);
              buf[i + 2] = (byte)Math.Min(255, buf[i + 2] * 255 / a);
            }
          }
          for (int y = 0; y < h; y++) Marshal.Copy(buf, y * row, IntPtr.Add(dd.Scan0, y * dd.Stride), row);
        } finally {
          src.UnlockBits(sd);
          dst.UnlockBits(dd);
        }
        return dst;
      }
    }

    // BIGGERSIZEOK may return a larger cached image: scale it down into a size x size box.
    private static Bitmap Fit(Bitmap src, int size) {
      if (src.Width <= size && src.Height <= size) return new Bitmap(src);
      double k = Math.Min((double)size / src.Width, (double)size / src.Height);
      int w = Math.Max(1, (int)Math.Round(src.Width * k)), h = Math.Max(1, (int)Math.Round(src.Height * k));
      Bitmap dst = new Bitmap(w, h, PixelFormat.Format32bppArgb);
      using (Graphics g = Graphics.FromImage(dst)) {
        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        g.PixelOffsetMode = PixelOffsetMode.HighQuality;
        g.CompositingMode = CompositingMode.SourceCopy;
        g.DrawImage(src, 0, 0, w, h);
      }
      return dst;
    }
  }
}
'@
}

$list = Get-Content -LiteralPath $ListPath -Raw -Encoding UTF8 | ConvertFrom-Json
foreach ($req in @($list)) {
  try {
    [ReviseLab.IconHelper]::Save([string]$req.target, [string]$req.out, $Size)
    $result = [ordered]@{ id = $req.id; ok = $true }
  } catch {
    $msg = $_.Exception.Message
    if ($_.Exception.InnerException) { $msg = $_.Exception.InnerException.Message }
    $result = [ordered]@{ id = $req.id; ok = $false; target = [string]$req.target; error = $msg }
  }
  Write-Output (ConvertTo-Json -Compress -InputObject $result)
}
