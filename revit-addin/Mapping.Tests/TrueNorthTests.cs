using BimDown.RevitAddin.Mapping;
using Xunit;

namespace BimDown.RevitAddin.Tests;

public class TrueNorthTests
{
    [Theory]
    [InlineData(30)]
    [InlineData(-20)]
    [InlineData(0)]
    [InlineData(135.5)]
    [InlineData(-90)]
    [InlineData(180)]
    public void Angle_is_clockwise_from_plus_y_to_true_north(double expected)
    {
        // By definition true north is (sin a, cos a) in project axes, true east 90° clockwise of it: (cos a, -sin a).
        // The +Y axis (0, 1) in true axes is its product with each of them.
        var a = expected * Math.PI / 180;
        Assert.Equal(expected, TrueNorth.FromProjectNorth(east: -Math.Sin(a), north: Math.Cos(a)), 4);
    }

    [Fact]
    public void Project_north_pointing_north_east_has_true_north_on_its_left()
        => Assert.Equal(-45, TrueNorth.FromProjectNorth(east: 1, north: 1), 4);

    [Fact]
    public void Half_a_turn_is_plus_180_and_zero_has_no_sign()
    {
        Assert.Equal(180, TrueNorth.FromProjectNorth(1e-12, -1));
        Assert.Equal(180, TrueNorth.FromProjectNorth(-1e-12, -1));
        Assert.False(double.IsNegative(TrueNorth.FromProjectNorth(0, 1)));
        Assert.False(double.IsNegative(TrueNorth.FromProjectNorth(1e-12, 1)));
    }

    [Fact]
    public void Written_only_when_someone_set_it()
    {
        Assert.Null(TrueNorth.Known(0));
        var dir = Directory.CreateTempSubdirectory().FullName;
        try
        {
            string Text(double? north)
            {
                ProjectWriter.WriteMetadata(dir, "p", "Revit 2026", north);
                return File.ReadAllText(Path.Combine(dir, "project_metadata.json"));
            }
            Assert.DoesNotContain("true_north_deg", Text(TrueNorth.Known(0)));
            using var json = System.Text.Json.JsonDocument.Parse(Text(TrueNorth.Known(-20.5)));
            Assert.Equal(-20.5, json.RootElement.GetProperty("true_north_deg").GetDouble());
        }
        finally { Directory.Delete(dir, true); }
    }
}
