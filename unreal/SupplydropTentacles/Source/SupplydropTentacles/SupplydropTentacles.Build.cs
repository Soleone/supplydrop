using UnrealBuildTool;

public class SupplydropTentacles : ModuleRules
{
    public SupplydropTentacles(ReadOnlyTargetRules Target) : base(Target)
    {
        PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
        PublicDependencyModuleNames.AddRange(new[] { "Core", "CoreUObject", "Engine" });
        PrivateDependencyModuleNames.Add("ProceduralMeshComponent");
    }
}
