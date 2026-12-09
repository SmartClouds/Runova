using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Runova.ServerCore.Data.Migrations;

/// <inheritdoc />
public partial class ProcessWatch : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "ProcessEvidence",
            columns: table => new
            {
                Id = table.Column<long>(type: "INTEGER", nullable: false)
                    .Annotation("Sqlite:Autoincrement", true),
                Resource = table.Column<string>(type: "TEXT", maxLength: 300, nullable: false),
                ContainerId = table.Column<string>(type: "TEXT", maxLength: 64, nullable: true),
                ContainerName = table.Column<string>(type: "TEXT", maxLength: 256, nullable: true),
                Stack = table.Column<string>(type: "TEXT", maxLength: 256, nullable: true),
                Pid = table.Column<int>(type: "INTEGER", nullable: false),
                StartTicks = table.Column<long>(type: "INTEGER", nullable: false),
                ProcessName = table.Column<string>(type: "TEXT", maxLength: 64, nullable: false),
                Signature = table.Column<string>(type: "TEXT", maxLength: 64, nullable: false),
                ReasonsJson = table.Column<string>(type: "TEXT", maxLength: 4000, nullable: false),
                SnapshotJson = table.Column<byte[]>(type: "BLOB", nullable: false),
                FirstSeenAt = table.Column<long>(type: "INTEGER", nullable: false),
                LastSeenAt = table.Column<long>(type: "INTEGER", nullable: false),
                Occurrences = table.Column<int>(type: "INTEGER", nullable: false),
                Status = table.Column<string>(type: "TEXT", maxLength: 20, nullable: false),
                ReviewedBy = table.Column<string>(type: "TEXT", maxLength: 256, nullable: true),
                ReviewedAt = table.Column<long>(type: "INTEGER", nullable: true),
                Note = table.Column<string>(type: "TEXT", maxLength: 500, nullable: true),
                Alerted = table.Column<bool>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_ProcessEvidence", x => x.Id);
            });

        migrationBuilder.CreateIndex(
            name: "IX_ProcessEvidence_Resource_Status",
            table: "ProcessEvidence",
            columns: new[] { "Resource", "Status" });

        migrationBuilder.CreateIndex(
            name: "IX_ProcessEvidence_Signature",
            table: "ProcessEvidence",
            column: "Signature");
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "ProcessEvidence");
    }
}
