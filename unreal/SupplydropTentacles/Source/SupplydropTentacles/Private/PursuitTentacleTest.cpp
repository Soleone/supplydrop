#include "PursuitTentacleComponent.h"

#if WITH_DEV_AUTOMATION_TESTS
#include "Components/BoxComponent.h"
#include "Components/SkeletalMeshComponent.h"
#include "Engine/Engine.h"
#include "Engine/SkeletalMesh.h"
#include "Engine/World.h"
#include "GameFramework/Character.h"
#include "GameFramework/PlayerController.h"
#include "Misc/AutomationTest.h"
#include "ProceduralMeshComponent.h"

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FTentacleTest, "Supplydrop.Tentacles.PlayerSnare",
    EAutomationTestFlags::ClientContext | EAutomationTestFlags::EngineFilter)

bool FTentacleTest::RunTest(const FString&)
{
    UWorld* World = nullptr;
    for (const auto& Context : GEngine->GetWorldContexts())
        if (Context.WorldType == EWorldType::Game) World = Context.World();
    if (!TestNotNull(TEXT("Run with -game on the empty Entry map"), World)) return false;

    auto* Controller = World->GetFirstPlayerController();
    auto* BP = LoadClass<AActor>(nullptr, TEXT("/SupplydropTentacles/BP_PlayerSnare.BP_PlayerSnare_C"));
    if (!TestNotNull(TEXT("Local controller"), Controller) || !TestNotNull(TEXT("Snare Blueprint"), BP)) return false;

    APawn* Original = Controller->GetPawn();
    const FVector Origin(0, 0, 10000);
    auto* Host = World->SpawnActor<AActor>(BP, Origin, FRotator::ZeroRotator);
    auto* Arm = Host->FindComponentByClass<UPursuitTentacleComponent>();
    if (!TestNotNull(TEXT("Blueprint has an arm"), Arm)) return false;

    auto* Pawn = World->SpawnActor<ACharacter>(Origin + FVector(1200, 0, 100), FRotator::ZeroRotator);
    Controller->Possess(Pawn);
    auto Step = [Arm](int32 Frames)
    {
        for (int32 I = 0; I < Frames; ++I)
            static_cast<UActorComponent*>(Arm)->TickComponent(1.f/60, LEVELTICK_All, &Arm->PrimaryComponentTick);
    };
    Step(1);
    TestTrue(TEXT("BeginPlay graph follows player zero"), Arm->Target == Pawn);
    TestTrue(TEXT("Extension rate"), FMath::IsNearlyEqual(Arm->Length, Arm->Speed/60, 0.01f));
    for (int32 I = 0; I < 60; ++I)
    {
        Pawn->AddActorWorldOffset(FVector(0, 6, 0));
        Step(1);
    }
    Step(180);
    TestTrue(TEXT("Catches moving target"), Arm->Phase == ETentaclePhase::Holding);
    TestTrue(TEXT("Follows the turn instead of cutting straight across"), Arm->Length > 1650);
    const FVector Contact = Arm->GetTipLocation() - Pawn->GetActorLocation();
    Pawn->AddActorWorldOffset(FVector(-50, 100, 40));
    Host->AddActorWorldOffset(FVector(30, 10, 0));
    Step(10);
    TestTrue(TEXT("Grip stays fixed on moving pawn"), Contact.Equals(Arm->GetTipLocation() - Pawn->GetActorLocation(), 0.1));
    auto* Mesh = Host->FindComponentByClass<UProceduralMeshComponent>();
    if (TestNotNull(TEXT("Dynamic skin"), Mesh) && TestNotNull(TEXT("Mesh section"), Mesh->GetProcMeshSection(0)))
    {
        const auto& Verts = Mesh->GetProcMeshSection(0)->ProcVertexBuffer;
        TestTrue(TEXT("Mesh updated at the tip"), Mesh->GetComponentTransform().TransformPosition(Verts.Last().Position).Equals(Arm->GetTipLocation(), 0.1));
        TestNotNull(TEXT("Skin material"), Mesh->GetMaterial(0));
    }

    Controller->UnPossess();
    Pawn->Destroy();
    Step(1);
    TestTrue(TEXT("Loss starts withdrawal"), Arm->Phase == ETentaclePhase::Retracting);
    Pawn = World->SpawnActor<ACharacter>(Origin + FVector(1200, 0, 100), FRotator::ZeroRotator);
    Controller->Possess(Pawn);
    Step(1);
    TestTrue(TEXT("Finds the new pawn"), Arm->Target == Pawn);
    Arm->MaxLength = 200;
    Step(30);
    TestTrue(TEXT("Respects reach limit"), Arm->Phase == ETentaclePhase::Blocked && Arm->Length <= 200.01);
    Arm->MaxLength = 4000;

    auto* Wall = World->SpawnActor<AActor>();
    auto* Box = NewObject<UBoxComponent>(Wall);
    Wall->SetRootComponent(Box);
    Box->SetBoxExtent(FVector(20, 120, 200));
    Box->SetCollisionProfileName(TEXT("BlockAll"));
    Box->RegisterComponent();
    Wall->SetActorLocation(Origin + FVector(600, 0, 100));
    Step(150);
    TestTrue(TEXT("Stops before a real wall"), Arm->Phase == ETentaclePhase::Blocked && Arm->GetTipLocation().X < 580);

    auto* Guide = World->SpawnActor<AActor>();
    Guide->SetRootComponent(NewObject<USceneComponent>(Guide));
    Guide->GetRootComponent()->RegisterComponent();
    Guide->SetActorLocation(Origin + FVector(600, 450, 100));
    Arm->Guides.Add(Guide);
    Step(180);
    TestTrue(TEXT("Steers around the wall"), Arm->Phase == ETentaclePhase::Holding);
    Arm->Retract();
    Step(240);
    TestTrue(TEXT("Release cancels tracking"), Arm->Phase == ETentaclePhase::Hidden && !Arm->Target && Arm->Length < 0.01);
    Arm->Guides.Reset();
    Arm->Pursue(Guide);
    Step(120);
    TestTrue(TEXT("Can pursue a non-player"), Arm->Target == Guide && Arm->Phase == ETentaclePhase::Holding);
    Guide->Destroy();
    Step(180);
    TestTrue(TEXT("Destroyed targets release"), Arm->Phase == ETentaclePhase::Hidden);

    // Mount an independent arm under a skeletal bone, as on a creature Blueprint.
    auto* Body = Pawn->GetMesh();
    auto* Cube = LoadObject<USkeletalMesh>(nullptr, TEXT("/Engine/EngineMeshes/SkeletalCube.SkeletalCube"));
    if (TestNotNull(TEXT("Engine test skeleton"), Cube))
    {
        Body->SetSkeletalMesh(Cube);
        const FName Bone = Body->GetBoneName(0);
        auto* Tail = NewObject<UPursuitTentacleComponent>(Pawn);
        Tail->SetupAttachment(Body, Bone);
        Tail->RegisterComponent();
        Tail->Pursue(Host);
        Pawn->AddActorWorldOffset(FVector(10, 200, 80));
        static_cast<UActorComponent*>(Tail)->TickComponent(0.1f, LEVELTICK_All, &Tail->PrimaryComponentTick);
        TestTrue(TEXT("Tail follows a moving bone"), !Bone.IsNone() &&
            Tail->GetComponentLocation().Equals(Body->GetSocketLocation(Bone), 0.01));
        TestTrue(TEXT("Mounted tail extends"), Tail->Length > 50);
        Tail->DestroyComponent();
        TestNull(TEXT("Removing the arm removes its skin"), Pawn->FindComponentByClass<UProceduralMeshComponent>());
    }

    if (Original) Controller->Possess(Original);
    Pawn->Destroy();
    Wall->Destroy();
    Host->Destroy();
    return true;
}
#endif
