using System.Text;
using Runova.ServerCore.FileIntegrity;

namespace Runova.ServerCore.Tests.FileIntegrity;

/// <summary>A script or an executable is known by its extension, a shebang, an ELF header or the exec bit.</summary>
public sealed class ScriptDetectorTests
{
    private const int ReadWrite = 0x1A4;

    private static byte[] Head(string text) => Encoding.UTF8.GetBytes(text);

    [Theory]
    [InlineData("files/uploads/shell.php")]
    [InlineData("files/uploads/SHELL.PHP")]
    [InlineData("files/x.phtml")]
    [InlineData("files/x.phar")]
    [InlineData("files/run.sh")]
    [InlineData("files/tool.py")]
    [InlineData("files/a.pl")]
    [InlineData("files/a.cgi")]
    [InlineData("files/a.jsp")]
    [InlineData("files/a.aspx")]
    [InlineData("files/a.rb")]
    [InlineData("files/a.exe")]
    [InlineData("files/a.so")]
    [InlineData("/var/www/html/wp-content/uploads/2026/12/cache.php")]
    [InlineData("files/image.php.jpg")]
    [InlineData("files/image.phtml.png")]
    [InlineData("files/uploads/.php")]
    public void An_extension_makes_a_script(string path)
    {
        Assert.True(ScriptDetector.IsScript(path, ReadWrite, []));
    }

    [Theory]
    [InlineData("files/index.html")]
    [InlineData("files/photo.jpg")]
    [InlineData("files/app.min.js")]
    [InlineData("files/archive.tar.gz")]
    [InlineData("files/php")]
    [InlineData("files/notes.sh.txt")]
    [InlineData("files/README")]
    public void Other_files_are_not_scripts(string path)
    {
        Assert.False(ScriptDetector.IsScript(path, ReadWrite, Head("hello")));
    }

    [Theory]
    [InlineData("#!/bin/sh\nid\n")]
    [InlineData("#!/usr/bin/env python3\n")]
    [InlineData("﻿#!/bin/bash\n")]
    public void A_shebang_makes_a_script_whatever_the_name(string head)
    {
        Assert.True(ScriptDetector.IsScript("files/uploads/thumb", ReadWrite, Head(head)));
    }

    [Fact]
    public void A_hash_that_is_not_a_shebang_is_not_a_script()
    {
        Assert.False(ScriptDetector.IsScript("files/notes", ReadWrite, Head("# notes\n")));
    }

    [Fact]
    public void An_elf_header_makes_an_executable()
    {
        Assert.True(ScriptDetector.IsScript("files/uploads/kworker", ReadWrite, [0x7F, (byte)'E', (byte)'L', (byte)'F', 2, 1]));
    }

    [Theory]
    [InlineData(0x1ED)]
    [InlineData(0x1A5)]
    [InlineData(0x1C0)]
    [InlineData(0x81ED)]
    public void The_exec_bit_makes_an_executable(int mode)
    {
        Assert.True(ScriptDetector.IsScript("files/uploads/thumb", mode, []));
    }

    [Fact]
    public void Without_a_mode_only_the_name_and_content_count()
    {
        Assert.False(ScriptDetector.IsScript("files/uploads/thumb", null, Head("data")));
    }
}
