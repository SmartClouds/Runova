using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Runova.Mail.Data.Migrations;

/// <inheritdoc />
public partial class _20261213175009_Sending : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<bool>(
            name: "IsAnswered",
            table: "Messages",
            type: "INTEGER",
            nullable: false,
            defaultValue: false);

        migrationBuilder.AddColumn<string>(
            name: "OtherHeaderId",
            table: "Messages",
            type: "TEXT",
            nullable: true);

        migrationBuilder.AddColumn<long>(
            name: "SendAt",
            table: "Messages",
            type: "INTEGER",
            nullable: true);

        migrationBuilder.AddColumn<string>(
            name: "SendProblem",
            table: "Messages",
            type: "TEXT",
            nullable: true);

        migrationBuilder.AddColumn<string>(
            name: "SendState",
            table: "Messages",
            type: "TEXT",
            maxLength: 20,
            nullable: true);

        migrationBuilder.AddColumn<string>(
            name: "ProviderDomainId",
            table: "Domains",
            type: "TEXT",
            nullable: true);

        migrationBuilder.AddColumn<bool>(
            name: "ProviderDomainIsOurs",
            table: "Domains",
            type: "INTEGER",
            nullable: false,
            defaultValue: false);

        migrationBuilder.AddColumn<Guid>(
            name: "ProviderId",
            table: "Domains",
            type: "TEXT",
            nullable: true);

        migrationBuilder.AddColumn<string>(
            name: "Sending",
            table: "Domains",
            type: "TEXT",
            maxLength: 30,
            nullable: false,
            defaultValue: "notSetUp");

        migrationBuilder.AddColumn<long>(
            name: "SendingCheckedAt",
            table: "Domains",
            type: "INTEGER",
            nullable: true);

        migrationBuilder.AddColumn<string>(
            name: "SendingProblem",
            table: "Domains",
            type: "TEXT",
            nullable: true);

        migrationBuilder.AddColumn<string>(
            name: "SendingRecords",
            table: "Domains",
            type: "TEXT",
            nullable: false,
            defaultValue: "[]");

        migrationBuilder.CreateTable(
            name: "Drafts",
            columns: table => new
            {
                Id = table.Column<Guid>(type: "TEXT", nullable: false),
                MailboxId = table.Column<Guid>(type: "TEXT", nullable: false),
                Version = table.Column<int>(type: "INTEGER", nullable: false),
                AnswersId = table.Column<Guid>(type: "TEXT", nullable: true),
                IsForward = table.Column<bool>(type: "INTEGER", nullable: false),
                Files = table.Column<string>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Drafts", x => x.Id);
                table.ForeignKey(
                    name: "FK_Drafts_Mailboxes_MailboxId",
                    column: x => x.MailboxId,
                    principalTable: "Mailboxes",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "Identities",
            columns: table => new
            {
                MailboxId = table.Column<Guid>(type: "TEXT", nullable: false),
                AddressId = table.Column<Guid>(type: "TEXT", nullable: false),
                Name = table.Column<string>(type: "TEXT", nullable: false),
                Signature = table.Column<string>(type: "TEXT", nullable: false),
                IsDefault = table.Column<bool>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Identities", x => new { x.MailboxId, x.AddressId });
                table.ForeignKey(
                    name: "FK_Identities_Addresses_AddressId",
                    column: x => x.AddressId,
                    principalTable: "Addresses",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
                table.ForeignKey(
                    name: "FK_Identities_Mailboxes_MailboxId",
                    column: x => x.MailboxId,
                    principalTable: "Mailboxes",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "Outgoing",
            columns: table => new
            {
                Id = table.Column<Guid>(type: "TEXT", nullable: false),
                MailboxId = table.Column<Guid>(type: "TEXT", nullable: false),
                SendId = table.Column<Guid>(type: "TEXT", nullable: false),
                Version = table.Column<int>(type: "INTEGER", nullable: false),
                CreatedAt = table.Column<long>(type: "INTEGER", nullable: false),
                DueAt = table.Column<long>(type: "INTEGER", nullable: true),
                FirstTriedAt = table.Column<long>(type: "INTEGER", nullable: true),
                Tries = table.Column<int>(type: "INTEGER", nullable: false),
                HandedAt = table.Column<long>(type: "INTEGER", nullable: true),
                HeaderId = table.Column<string>(type: "TEXT", nullable: false),
                ProviderId = table.Column<Guid>(type: "TEXT", nullable: true),
                ProviderMessageId = table.Column<string>(type: "TEXT", nullable: true),
                Recipients = table.Column<string>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Outgoing", x => x.Id);
                table.ForeignKey(
                    name: "FK_Outgoing_Mailboxes_MailboxId",
                    column: x => x.MailboxId,
                    principalTable: "Mailboxes",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "Providers",
            columns: table => new
            {
                Id = table.Column<Guid>(type: "TEXT", nullable: false),
                Kind = table.Column<string>(type: "TEXT", maxLength: 20, nullable: false),
                IsDefault = table.Column<bool>(type: "INTEGER", nullable: false),
                CreatedAt = table.Column<long>(type: "INTEGER", nullable: false),
                HookId = table.Column<string>(type: "TEXT", nullable: true),
                HookUrl = table.Column<string>(type: "TEXT", nullable: true),
                HookProblem = table.Column<string>(type: "TEXT", nullable: true),
                Problem = table.Column<string>(type: "TEXT", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Providers", x => x.Id);
            });

        migrationBuilder.CreateIndex(
            name: "IX_Messages_MailboxId_OtherHeaderId",
            table: "Messages",
            columns: new[] { "MailboxId", "OtherHeaderId" });

        migrationBuilder.CreateIndex(
            name: "IX_Domains_ProviderId",
            table: "Domains",
            column: "ProviderId");

        migrationBuilder.CreateIndex(
            name: "IX_Drafts_MailboxId",
            table: "Drafts",
            column: "MailboxId");

        migrationBuilder.CreateIndex(
            name: "IX_Identities_AddressId",
            table: "Identities",
            column: "AddressId");

        migrationBuilder.CreateIndex(
            name: "IX_Outgoing_DueAt",
            table: "Outgoing",
            column: "DueAt");

        migrationBuilder.CreateIndex(
            name: "IX_Outgoing_MailboxId_CreatedAt",
            table: "Outgoing",
            columns: new[] { "MailboxId", "CreatedAt" });

        migrationBuilder.CreateIndex(
            name: "IX_Outgoing_ProviderMessageId",
            table: "Outgoing",
            column: "ProviderMessageId");

        migrationBuilder.CreateIndex(
            name: "IX_Outgoing_SendId",
            table: "Outgoing",
            column: "SendId");

        migrationBuilder.CreateIndex(
            name: "IX_Providers_Kind",
            table: "Providers",
            column: "Kind",
            unique: true);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "Drafts");

        migrationBuilder.DropTable(
            name: "Identities");

        migrationBuilder.DropTable(
            name: "Outgoing");

        migrationBuilder.DropTable(
            name: "Providers");

        migrationBuilder.DropIndex(
            name: "IX_Messages_MailboxId_OtherHeaderId",
            table: "Messages");

        migrationBuilder.DropIndex(
            name: "IX_Domains_ProviderId",
            table: "Domains");

        migrationBuilder.DropColumn(
            name: "IsAnswered",
            table: "Messages");

        migrationBuilder.DropColumn(
            name: "OtherHeaderId",
            table: "Messages");

        migrationBuilder.DropColumn(
            name: "SendAt",
            table: "Messages");

        migrationBuilder.DropColumn(
            name: "SendProblem",
            table: "Messages");

        migrationBuilder.DropColumn(
            name: "SendState",
            table: "Messages");

        migrationBuilder.DropColumn(
            name: "ProviderDomainId",
            table: "Domains");

        migrationBuilder.DropColumn(
            name: "ProviderDomainIsOurs",
            table: "Domains");

        migrationBuilder.DropColumn(
            name: "ProviderId",
            table: "Domains");

        migrationBuilder.DropColumn(
            name: "Sending",
            table: "Domains");

        migrationBuilder.DropColumn(
            name: "SendingCheckedAt",
            table: "Domains");

        migrationBuilder.DropColumn(
            name: "SendingProblem",
            table: "Domains");

        migrationBuilder.DropColumn(
            name: "SendingRecords",
            table: "Domains");
    }
}
