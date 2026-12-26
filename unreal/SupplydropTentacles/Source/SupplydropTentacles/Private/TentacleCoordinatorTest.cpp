#include "TentacleCoordinatorComponent.h"

#if WITH_DEV_AUTOMATION_TESTS
#include "PursuitTentacleComponent.h"
#include "Engine/Engine.h"
#include "Engine/World.h"
#include "GameFramework/Character.h"
#include "GameFramework/PlayerController.h"
#include "Misc/AutomationTest.h"

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FTentacleTeamTest, "Supplydrop.Tentacles.EscapeNet",
    EAutomationTestFlags::ClientContext | EAutomationTestFlags::EngineFilter)

bool FTentacleTeamTest::RunTest(const FString&)
{
    UWorld* World = nullptr;
    for (const auto& Context : GEngine->GetWorldContexts())
        if (Context.WorldType == EWorldType::Game) World = Context.World();
    if (!TestNotNull(TEXT("Run with -game on Entry"), World)) return false;
    auto* BP = LoadClass<AActor>(nullptr, TEXT("/SupplydropTentacles/BP_EscapeNet.BP_EscapeNet_C"));
    auto* Controller = World->GetFirstPlayerController();
    if (!TestNotNull(TEXT("Example Blueprint"), BP) || !TestNotNull(TEXT("Player controller"), Controller)) return false;

    const FVector Origin(0, 0, 14000);
    auto* Host = World->SpawnActor<AActor>(BP, Origin, FRotator::ZeroRotator);
    auto* Team = Host->FindComponentByClass<UTentacleCoordinatorComponent>();
    TInlineComponentArray<UPursuitTentacleComponent*> Arms(Host);
    if (!TestNotNull(TEXT("Coordinator"), Team) || !TestEqual(TEXT("Four arms"), Arms.Num(), 4)) return false;
    APawn* Original = Controller->GetPawn();
    auto* Victim = World->SpawnActor<ACharacter>(Origin + FVector(0,0,120), FRotator::ZeroRotator);
    Controller->Possess(Victim);
    auto Tick = [](UActorComponent* Component)
    {
        Component->TickComponent(1.f/30, LEVELTICK_All, &Component->PrimaryComponentTick);
    };
    auto Step = [&](int Frames)
    {
        for (int I = 0; I < Frames; ++I)
        {
            Tick(Team);
            for (auto* Arm : Arms) Tick(Arm);
        }
    };
    auto Count = [&](ETentaclePhase Phase)
    {
        int N = 0;
        for (auto* Arm : Arms) N += Arm->Phase == Phase;
        return N;
    };
    Team->bBlockPawns = true;
    Step(160);
    TestTrue(TEXT("Graph acquires player"), Team->Target == Victim);
    TestEqual(TEXT("One grip"), Count(ETentaclePhase::Holding), 1);
    TestEqual(TEXT("Three barriers"), Count(ETentaclePhase::Guarding), 3);
    for (auto* Arm : Arms)
    {
        if (!Arm->bGuardingLane) continue;
        TestTrue(TEXT("Deployed lane solid"), Arm->IsLaneSolid());
        for (auto* Other : Arms)
            if (Arm != Other && Other->bGuardingLane)
                TestFalse(TEXT("Guards have distinct jobs"), (Arm->LaneStart + Arm->LaneEnd).Equals(Other->LaneStart + Other->LaneEnd, 1));
    }

    // Cross a decision boundary while running straight at a deployed guard.
    // Previously the whole formation withdrew before the player reached it.
    Victim->AddActorWorldOffset(FVector(185,0,0));
    Step(38);
    TestTrue(TEXT("Flanks redeploy in turns"), Count(ETentaclePhase::Guarding) >= 2);
    FHitResult Hit;
    Victim->AddActorWorldOffset(FVector(600,0,0), true, &Hit);
    TestTrue(TEXT("Pawn sweep stopped at the forward lane"), Hit.bBlockingHit && Hit.GetActor() == Host);
    Team->Disengage();
    Victim->AddActorWorldOffset(FVector(600,0,0), true, &Hit);
    TestFalse(TEXT("Disengage immediately releases pawn"), Hit.bBlockingHit);
    Step(120);

    auto* Exit = World->SpawnActor<AActor>();
    Exit->SetRootComponent(NewObject<USceneComponent>(Exit));
    Exit->GetRootComponent()->RegisterComponent();
    Exit->SetActorLocation(Victim->GetActorLocation());
    Team->Exits = {Exit, Exit};
    Team->Hunters = 0;
    Team->Hunt(Victim);
    Step(180);
    TestEqual(TEXT("Only one guard at duplicate exit"), Count(ETentaclePhase::Guarding), 1);
    for (auto* Arm : Arms) TestFalse(TEXT("No barrier inside pawn"), Arm->IsLaneSolid());
    Victim->AddActorWorldOffset(FVector(-500,0,0));
    Step(2);
    for (auto* Arm : Arms)
        if (Arm->bGuardingLane) TestTrue(TEXT("Solid once clear"), Arm->IsLaneSolid());

    Team->bBlockPawns = false;
    Exit->AddActorWorldOffset(FVector(0,450,0));
    Team->Replan();
    Step(180);
    for (auto* Arm : Arms)
        if (Arm->bGuardingLane)
        {
            TestTrue(TEXT("Moved exit"), ((Arm->LaneStart+Arm->LaneEnd)*0.5).Equals(Exit->GetActorLocation(), 0.1));
            TestFalse(TEXT("Visual lane"), Arm->IsLaneSolid());
        }
    TestEqual(TEXT("Guard retained"), Count(ETentaclePhase::Guarding), 1);

    Team->Exits.Reset();
    Team->ArmTag = TEXT("Left");
    Arms[0]->ComponentTags.Add(Team->ArmTag);
    Team->Replan();
    Step(180);
    TestEqual(TEXT("Tag limits membership"), Count(ETentaclePhase::Guarding), 1);
    Team->Prediction = 0;
    Victim->AddActorWorldOffset(FVector(0,20,0));
    Team->Replan();
    Step(300);
    const FVector Center = (Arms[0]->LaneStart + Arms[0]->LaneEnd)*0.5;
    TestTrue(TEXT("New lane ahead of the turn"), Center.Y > Victim->GetActorLocation().Y + 300);
    TestTrue(TEXT("Lone guard deployed"), Arms[0]->Phase == ETentaclePhase::Guarding);
    Victim->AddActorWorldOffset(FVector(0,185,0));
    Step(38);
    TestTrue(TEXT("A lone guard holds its ground as the pawn approaches"),
        Arms[0]->Phase == ETentaclePhase::Guarding && ((Arms[0]->LaneStart + Arms[0]->LaneEnd)*0.5).Equals(Center, 0.1));

    auto* Remote = World->SpawnActor<AActor>();
    auto* FloorTrap = NewObject<UPursuitTentacleComponent>(Remote);
    Remote->SetRootComponent(FloorTrap);
    FloorTrap->ComponentTags.Add(Team->ArmTag);
    FloorTrap->RegisterComponent();
    Remote->SetActorLocation(Origin + FVector(300, -200, 0));
    Team->AdditionalHosts.Add(Remote);
    Team->Hunters = 2;
    Team->Replan();
    Step(2);
    Tick(FloorTrap);
    TestTrue(TEXT("A separate host joins the hunt"), FloorTrap->Target == Victim && !FloorTrap->bGuardingLane);
    Team->AdditionalHosts.Reset();
    Team->Replan();
    Step(1);
    TestNull(TEXT("Removed host is released"), FloorTrap->Target.Get());
    Remote->Destroy();
    Victim->Destroy();
    Step(180);
    TestEqual(TEXT("Target loss recalls team"), Count(ETentaclePhase::Hidden), 4);
    if (Original) Controller->Possess(Original);
    Host->Destroy();
    Exit->Destroy();
    return true;
}
#endif
