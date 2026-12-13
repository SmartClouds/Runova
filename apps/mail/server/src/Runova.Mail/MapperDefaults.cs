using Riok.Mapperly.Abstractions;

// As in the server core: a target member with no source fails the build, while source members a
// target leaves out, such as secrets, need no ignore list.
[assembly: MapperDefaults(
    RequiredMappingStrategy = RequiredMappingStrategy.Target,
    EnumMappingStrategy = EnumMappingStrategy.ByName,
    AutoUserMappings = false)]
