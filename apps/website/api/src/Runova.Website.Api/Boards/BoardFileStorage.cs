using System.Globalization;
using System.Security.Cryptography;
using Hangfire;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using Runova.Website.Api.Problems;
using Runova.Website.Core.Boards;
using Runova.Website.Core.Media;
using Runova.Website.Core.Problems;
using Runova.Website.Data;
using Runova.Website.Data.Boards;

namespace Runova.Website.Api.Boards;

/// <summary>
/// The folder the files on boards are in (<c>Website:BoardFilesPath</c>, or <c>board-files</c>
/// under the content root). Nothing serves it: a file only leaves through an endpoint that checked
/// who asks. A file has a random name and no ending, so it is nothing a server would run either.
/// </summary>
internal sealed class BoardFileStorage(IConfiguration configuration, IWebHostEnvironment environment, TimeProvider time) : IDisposable
{
    /// <summary>The longest side of a picture's preview, and of the picture behind a board.</summary>
    public const int PreviewSide = 1200;
    public const int BackgroundSide = 2560;

    // Decoding a large picture takes a few hundred megabytes for a moment, so only two at once.
    private readonly SemaphoreSlim _pictures = new(2);

    public string Folder { get; } = Path.GetFullPath(configuration["Website:BoardFilesPath"] ?? Path.Combine(environment.ContentRootPath, "board-files"));

    /// <summary>Writes a file and returns its path under the folder, always with forward slashes.</summary>
    public async Task<string> SaveAsync(Stream content, CancellationToken cancellationToken)
    {
        var now = time.GetUtcNow();
        var path = string.Create(CultureInfo.InvariantCulture, $"{now:yyyy}/{now:MM}/{Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(16))}");
        var full = Full(path);
        Directory.CreateDirectory(Path.GetDirectoryName(full)!);
        await using var file = new FileStream(full, FileMode.CreateNew, FileAccess.Write, FileShare.None);
        await content.CopyToAsync(file, cancellationToken);
        return path;
    }

    /// <summary>The stored file, or null when it is gone from the disk.</summary>
    public FileStream? Open(string path)
    {
        try
        {
            return new FileStream(Full(path), FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete);
        }
        catch (Exception e) when (e is FileNotFoundException or DirectoryNotFoundException)
        {
            return null;
        }
    }

    /// <summary>A smaller WebP of a picture, or null when the file is not one Runova can draw.</summary>
    public async Task<ProcessedImage?> PictureAsync(IFormFile file, int maxSide, CancellationToken cancellationToken)
    {
        await _pictures.WaitAsync(cancellationToken);
        try
        {
            using var buffer = new MemoryStream((int)file.Length);
            await file.CopyToAsync(buffer, cancellationToken);
            return MediaImages.Smaller(buffer.ToArray(), maxSide);
        }
        finally
        {
            _pictures.Release();
        }
    }

    public void Delete(params string?[] paths)
    {
        foreach (var path in paths.OfType<string>())
        {
            File.Delete(Full(path));
        }
    }

    public void Dispose() => _pictures.Dispose();

    private string Full(string path) => Path.Combine(Folder, path);

    /// <summary>The one file of a multipart upload, or why it is refused.</summary>
    public static async Task<(IFormFile? File, Results<ValidationProblem, ProblemHttpResult>? Refusal)> ReadAsync(HttpContext http)
    {
        if (!http.Request.HasFormContentType)
        {
            return (null, ApiProblems.Invalid("file", "Send the file as multipart/form-data, in a part named file."));
        }

        try
        {
            var form = await http.Request.ReadFormAsync(new FormOptions { ValueCountLimit = 8, MultipartBodyLengthLimit = BoardFiles.MaxBytes + 1 }, http.RequestAborted);
            return form.Files.GetFile("file") switch
            {
                null => (null, ApiProblems.Invalid("file", "Send the file in a part named file.")),
                { Length: > BoardFiles.MaxBytes } => (null, TooLarge()),
                { Length: 0 } => (null, ApiProblems.Invalid("file", "The file is empty.")),
                var file => (file, null),
            };
        }
        catch (BadHttpRequestException e) when (e.StatusCode == StatusCodes.Status413PayloadTooLarge)
        {
            return (null, TooLarge());
        }
        catch (InvalidDataException)
        {
            return (null, http.Request.ContentLength > BoardFiles.MaxBytes ? TooLarge() : ApiProblems.Invalid("file", "The multipart body could not be read."));
        }
    }

    private static ProblemHttpResult TooLarge() =>
        ApiProblems.Of(ProblemTypes.PayloadTooLarge, $"A file is at most {BoardFiles.MaxBytes / 1024 / 1024} MB.");
}

/// <summary>
/// Removes stored files no row names any more. They are never removed when a card is deleted: a
/// copy of the card may have the same file, and a change that is rolled back would have lost it.
/// A file younger than a day stays, since its row may still be on the way.
/// </summary>
internal sealed class BoardFilesPurgeJob(AppDbContext db, BoardFileStorage storage, TimeProvider time)
{
    private const int Chunk = 500;

    [DisableConcurrentExecution(timeoutInSeconds: 60)]
    public async Task RunAsync(CancellationToken cancellationToken)
    {
        if (!Directory.Exists(storage.Folder))
        {
            return;
        }

        var before = time.GetUtcNow().UtcDateTime.AddDays(-1);
        var old = Directory.EnumerateFiles(storage.Folder, "*", SearchOption.AllDirectories)
            .Where(f => File.GetLastWriteTimeUtc(f) < before)
            .Select(f => Path.GetRelativePath(storage.Folder, f).Replace('\\', '/'));
        foreach (var chunk in old.Chunk(Chunk))
        {
            var used = (await db.BoardAttachments.AsNoTracking()
                .Where(a => chunk.Contains(a.Path) || chunk.Contains(a.PreviewPath))
                .Select(a => new { a.Path, a.PreviewPath }).ToListAsync(cancellationToken))
                .SelectMany(a => new[] { a.Path, a.PreviewPath }).ToHashSet();
            storage.Delete([.. chunk.Where(f => !used.Contains(f))]);
        }
    }
}
