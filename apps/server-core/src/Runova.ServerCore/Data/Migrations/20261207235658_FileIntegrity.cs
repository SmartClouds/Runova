using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Runova.ServerCore.Data.Migrations;

/// <inheritdoc />
public partial class FileIntegrity : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "FileChecks",
            columns: table => new
            {
                SiteId = table.Column<string>(type: "TEXT", maxLength: 63, nullable: false),
                CheckedAt = table.Column<long>(type: "INTEGER", nullable: false),
                StackId = table.Column<Guid>(type: "TEXT", nullable: true),
                Release = table.Column<int>(type: "INTEGER", nullable: true),
                Changes = table.Column<byte[]>(type: "BLOB", nullable: false),
                AlertedScripts = table.Column<string>(type: "TEXT", maxLength: 20000, nullable: false),
                Problem = table.Column<string>(type: "TEXT", maxLength: 1000, nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_FileChecks", x => x.SiteId);
            });

        migrationBuilder.CreateTable(
            name: "FileExpectations",
            columns: table => new
            {
                Id = table.Column<long>(type: "INTEGER", nullable: false)
                    .Annotation("Sqlite:Autoincrement", true),
                SiteId = table.Column<string>(type: "TEXT", maxLength: 63, nullable: false),
                Source = table.Column<string>(type: "TEXT", maxLength: 20, nullable: false),
                Path = table.Column<string>(type: "TEXT", maxLength: 4096, nullable: false),
                Folder = table.Column<bool>(type: "INTEGER", nullable: false),
                Sha256 = table.Column<string>(type: "TEXT", maxLength: 64, nullable: true),
                Reason = table.Column<string>(type: "TEXT", maxLength: 200, nullable: false),
                CreatedBy = table.Column<string>(type: "TEXT", maxLength: 256, nullable: false),
                CreatedAt = table.Column<long>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_FileExpectations", x => x.Id);
            });

        migrationBuilder.CreateTable(
            name: "FileManifests",
            columns: table => new
            {
                StackId = table.Column<Guid>(type: "TEXT", nullable: false),
                Number = table.Column<int>(type: "INTEGER", nullable: false),
                CreatedAt = table.Column<long>(type: "INTEGER", nullable: false),
                Files = table.Column<int>(type: "INTEGER", nullable: false),
                Bytes = table.Column<long>(type: "INTEGER", nullable: false),
                OriginalsKept = table.Column<int>(type: "INTEGER", nullable: false),
                Data = table.Column<byte[]>(type: "BLOB", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_FileManifests", x => new { x.StackId, x.Number });
            });

        migrationBuilder.CreateIndex(
            name: "IX_FileExpectations_SiteId_Source_Path",
            table: "FileExpectations",
            columns: new[] { "SiteId", "Source", "Path" },
            unique: true);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "FileChecks");

        migrationBuilder.DropTable(
            name: "FileExpectations");

        migrationBuilder.DropTable(
            name: "FileManifests");
    }
}
