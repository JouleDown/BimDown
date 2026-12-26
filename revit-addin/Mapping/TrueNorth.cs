namespace BimDown.RevitAddin.Mapping;

/// <summary>
/// project_metadata.json <c>true_north_deg</c>: degrees clockwise, seen from
/// above, from +Y (project north) to true north, in (-180, 180].
/// </summary>
static class TrueNorth
{
    /// <summary>
    /// From where project north points in the shared (true north) system: the
    /// east and north parts of the +Y axis there. Its bearing is the angle
    /// clockwise from true north to +Y, so true north is that much the other way.
    /// Going by a direction leaves nothing to the sign of ProjectPosition.Angle.
    /// </summary>
    internal static double FromProjectNorth(double east, double north)
    {
        var degrees = Math.Round(-Math.Atan2(east, north) * 180 / Math.PI, 4);
        // (+ 0.0: no "-0")
        return degrees <= -180 ? degrees + 360 : degrees + 0.0;
    }

    /// <summary>What to write: Revit starts every project at 0, so 0 does not say that anyone set it. Null = leave it out (unknown).</summary>
    internal static double? Known(double degrees) => degrees == 0 ? null : degrees;
}
