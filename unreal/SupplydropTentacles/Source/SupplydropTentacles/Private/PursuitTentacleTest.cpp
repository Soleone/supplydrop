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
    TestTrue(TEXT("Eases out of the socket"), Arm->Length > 0 && Arm->Length < Arm->Speed/60);
    for (int32 I = 0; I < 60; ++I)
    {
        Pawn->AddActorWorldOffset(FVector(0, 6, 0));
        Step(1);
    }
    const float Running = Arm->Length;
    Step(1);
    TestTrue(TEXT("Accelerates to full extension speed"), FMath::IsNearlyEqual(Arm->Length - Running, Arm->Speed/60, 0.01f));
    Step(179);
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
    const float Held = Arm->Length;
    Arm->Retract();
    Step(1);
    TestTrue(TEXT("Eases into withdrawal"), Arm->Length < Held && Arm->Length > Held - Arm->Speed/60);
    Step(239);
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
        TestTrue(TEXT("Mounted tail extends"), Tail->Length > 15 && Tail->Length < Tail->Speed * 0.1);
        Tail->DestroyComponent();
        TestNull(TEXT("Removing the arm removes its skin"), Pawn->FindComponentByClass<UProceduralMeshComponent>());
    }

    if (Original) Controller->Possess(Original);
    Pawn->Destroy();
    Wall->Destroy();
    Host->Destroy();
    return true;
}

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FTentacleCurveTest, "Supplydrop.Tentacles.SpatialReach",
    EAutomationTestFlags::ClientContext | EAutomationTestFlags::EngineFilter)

bool FTentacleCurveTest::RunTest(const FString&)
{
    UWorld* World = nullptr;
    for (const auto& Context : GEngine->GetWorldContexts())
        if (Context.WorldType == EWorldType::Game) World = Context.World();
    if (!TestNotNull(TEXT("Run in game mode"), World)) return false;

    const FVector Root(0, 0, 16000);
    auto MakePoint = [World](FVector P)
    {
        auto* Actor = World->SpawnActor<AActor>();
        Actor->SetRootComponent(NewObject<USceneComponent>(Actor));
        Actor->GetRootComponent()->RegisterComponent();
        Actor->SetActorLocation(P);
        return Actor;
    };
    auto* Host = MakePoint(Root);
    auto* Arm = NewObject<UPursuitTentacleComponent>(Host);
    Arm->SetupAttachment(Host->GetRootComponent());
    Arm->RegisterComponent();
    Arm->bWrapTarget = false;
    Arm->TrailLength = 0;
    Arm->WaveHeight = 0;
    Arm->MotionWeight = 0;
    Arm->BendRadius = 150;
    const FVector Corner = Root + FVector(650, 0, 72);
    const FVector Slope(0, 0.8, 0.6);
    auto* Guide = MakePoint(Corner);
    auto* Goal = MakePoint(Corner + Slope * 900);
    Arm->Guides = {Guide, Guide};
    Arm->Pursue(Goal);
    auto Step = [Arm](float Seconds)
    {
        static_cast<UActorComponent*>(Arm)->TickComponent(Seconds, LEVELTICK_All, &Arm->PrimaryComponentTick);
    };
    Step(3);
    TestTrue(TEXT("Free tip reaches a point in space"), Arm->Phase == ETentaclePhase::Reached &&
        Arm->GetTipLocation().Equals(Goal->GetActorLocation(), 0.01));

    // Measure the actual skin across a right angle tilted away from the floor.
    auto* Mesh = Host->FindComponentByClass<UProceduralMeshComponent>();
    if (TestNotNull(TEXT("Reach skin"), Mesh) && TestNotNull(TEXT("Rings"), Mesh->GetProcMeshSection(0)))
    {
        auto Ring = [Mesh](int32 I)
        {
            const auto& V = Mesh->GetProcMeshSection(0)->ProcVertexBuffer;
            return Mesh->GetComponentTransform().TransformPosition((V[13*I+1].Position + V[13*I+7].Position) * 0.5);
        };
        const FVector Center = Corner + (Slope - FVector::ForwardVector) * Arm->BendRadius;
        int32 Samples = 0;
        double Error = 0;
        for (int32 I = 0; I < 193; ++I)
        {
            const FVector Offset = Ring(I) - Center;
            if (Offset.X <= 0 || FVector::DotProduct(Offset, Slope) >= 0) continue;
            Error = FMath::Max(Error, FMath::Abs(Offset.Size() - Arm->BendRadius));
            ++Samples;
        }
        TestTrue(TEXT("Quarter circle follows chosen radius within half a centimetre"), Samples > 20 && Error < 0.5);

        Arm->WaveHeight = 35;
        Step(0.2f);
        FBox Travel(ForceInit);
        for (int32 I = 0; I < 8; ++I)
        {
            Arm->WavePhase = I * 45;
            Step(0.2f);
            Travel += Ring(85);
        }
        TestTrue(TEXT("Body waves in three axes"), Travel.GetSize().GetMin() > 5);
        TestTrue(TEXT("Wave keeps both endpoints pinned"), Ring(0).Equals(Root, 0.01) &&
            Ring(192).Equals(Goal->GetActorLocation(), 0.01));
        const double Length = Arm->Length;
        Goal->AddActorWorldOffset(FVector(-200, 310, 240));
        Step(0.1f);
        TestTrue(TEXT("Moving goal draws out the waving arm at its extension speed"),
            Arm->Phase == ETentaclePhase::Pursuing && FMath::IsNearlyEqual(Arm->Length - Length, 80., 0.01));

        Arm->Guides.Reset();
        Arm->WaveHeight = 0;
        const FVector Rest = Root + FVector(1100, 0, 72);
        Goal->SetActorLocation(Rest);
        Step(3);
        const FVector Straight = Ring(96);
        Arm->MotionWeight = 1;
        Step(1.f/60);
        TestTrue(TEXT("A suspended body sags below the direct path"), Ring(96).Z < Straight.Z - 35);

        // Pull sideways for a quarter second and stop. Check the moving
        // mesh itself, including how the bend settles after the tip stops.
        auto Pull = [&](int32 Hz)
        {
            Goal->SetActorLocation(Rest);
            Step(3);
            for (int32 I = 1; I <= Hz / 4; ++I)
            {
                Goal->SetActorLocation(Rest + FVector(0, 640. * I / Hz, 0));
                Step(1.f / Hz);
            }
            return Ring(96);
        };
        const FVector Slow = Pull(32);
        const FVector Fast = Pull(120);
        AddInfo(FString::Printf(TEXT("Midpoint at 32 Hz %s and 120 Hz %s"), *Slow.ToString(), *Fast.ToString()));
        TestTrue(TEXT("Body lag is consistent at different frame rates"), Slow.Equals(Fast, 1));
        TestTrue(TEXT("Motion carries the tip without detaching the socket"),
            Ring(0).Equals(Root, 0.01) && Ring(192).Equals(Goal->GetActorLocation(), 0.01));
        for (int32 I = 0; I < 21; ++I) Step(1.f/60);
        const FVector Swing = Ring(96);
        for (int32 I = 0; I < 90; ++I) Step(1.f/60);
        const FVector Settled = Ring(96);
        TestTrue(TEXT("Body lags then swings through the resting pose"),
            Fast.Y < Settled.Y - 20 && Swing.Y > Settled.Y + 1);
        Step(3);
        TestTrue(TEXT("Residual swing decays"), Settled.Equals(Ring(96), 0.2));

        // The shoulder contracts first. The heavier head pulls back farther,
        // tracks a moving target and lands at the same time as a light tip.
        Arm->GripRadius = 80;
        auto Radius = [Mesh](int32 I)
        {
            const auto& V = Mesh->GetProcMeshSection(0)->ProcVertexBuffer;
            return FVector::Dist(V[13*I+1].Position, V[13*I+7].Position) * 0.5;
        };
        double LightGap = 0;
        for (float Head : {0.f, 1.f})
        {
            Goal->SetActorLocation(Root + FVector(540, 0, 170));
            Arm->HeadWeight = Head;
            Arm->Strike(Goal);
            Step(2);
            double MinDot = 1;
            int32 PeakTick = 0, PeakRing = 0;
            const double Shoulder = Radius(63);
            const double ReadyGap = FVector::Dist(Ring(192), Goal->GetActorLocation());
            TestTrue(TEXT("Ready before wind-up"), Arm->Phase == ETentaclePhase::Windup);
            for (int32 I = 1; I <= 85; ++I)
            {
                Goal->AddActorWorldOffset(FVector(0, 1, 0));
                Step(1.f/60);
                for (int32 J = 1; J < 192; ++J)
                {
                    const double Dot = FVector::DotProduct((Ring(J) - Ring(J-1)).GetSafeNormal(),
                        (Ring(J+1) - Ring(J)).GetSafeNormal());
                    if (Dot < MinDot)
                    {
                        MinDot = Dot;
                        PeakTick = I;
                        PeakRing = J;
                    }
                }
                if (I == 54)
                {
                    const FVector Aim = Goal->GetActorLocation() - Ring(192);
                    TestTrue(TEXT("Tensed shoulder and aimed neck"), Radius(63) > Shoulder * 1.3 &&
                        Aim.Size() > ReadyGap + 95 && FVector::DotProduct(Aim.GetSafeNormal(),
                            (Ring(192) - Ring(191)).GetSafeNormal()) > 0.97);
                }
                if (I == 66)
                {
                    const double Gap = FVector::Dist(Ring(192), Goal->GetActorLocation());
                    if (!Head) LightGap = Gap;
                    else TestTrue(TEXT("Heavy head hangs back"), Gap > LightGap + 60);
                }
            }
            AddInfo(FString::Printf(TEXT("Strike peak bend %.2f degrees at tick %d ring %d"), FMath::RadiansToDegrees(acos(MinDot)), PeakTick, PeakRing));
            TestTrue(TEXT("Strike keeps a smooth curve"), MinDot > 0.96);
            TestTrue(TEXT("Strike reaches the moving surface"), Arm->Phase == ETentaclePhase::Striking &&
                FMath::IsNearlyEqual(FVector::Dist(Ring(192), Goal->GetActorLocation()), 80., 0.01));
            TestTrue(TEXT("A weighted strike keeps its normal taper"), Radius(175) < Radius(150));
            for (int32 I = 0; I < 30; ++I) Step(1.f/60);
            TestTrue(TEXT("Recoil releases contact"), Arm->Phase == ETentaclePhase::Recovering &&
                FVector::Dist(Ring(192), Goal->GetActorLocation()) > 150);
            for (int32 I = 0; I < 120; ++I) Step(1.f/60);
            TestTrue(TEXT("One strike then withdraw"), Arm->Phase == ETentaclePhase::Hidden && !Arm->Target);
        }
        Arm->Track(Goal);
        Step(2);
        const FVector Before = Ring(192);
        const FVector ShoulderBefore = Ring(64);
        Goal->AddActorWorldOffset(FVector(0, 90, 40));
        for (int32 I = 0; I < 6; ++I) Step(1.f/60);
        const FVector Aim = Goal->GetActorLocation() - Ring(192);
        TestTrue(TEXT("Tip leads the shoulder without touching the target"), Arm->Phase == ETentaclePhase::Tracking &&
            Aim.Size() > Arm->GripRadius && Ring(192).Y - Before.Y > Ring(64).Y - ShoulderBefore.Y + 20 &&
            FVector::DotProduct(Aim.GetSafeNormal(), (Ring(192) - Ring(191)).GetSafeNormal()) > 0.97);
        Step(3);
        const FVector Resting = Ring(192);
        const double Narrow = Radius(175);
        Arm->bBulbousTip = true;
        Step(3);
        TestTrue(TEXT("Optional bulb changes only the skin"), Radius(175) > Narrow * 1.9 &&
            Ring(192).Equals(Resting, 0.01) && Arm->Phase == ETentaclePhase::Tracking);
        Arm->bBulbousTip = false;
        const FVector Base = Ring(32);
        auto Observe = [&](int32 Frames)
        {
            for (int32 I = 0; I < Frames; ++I) Step(1.f/60);
            return FVector::Dist(Ring(192), Goal->GetActorLocation());
        };
        Arm->Curiosity = 0;
        Observe(75);
        TestTrue(TEXT("Zero curiosity holds steady"), Ring(192).Equals(Resting, 0.01));
        Step(3);
        Arm->Curiosity = 1;
        const double Peek = Observe(75);
        TestTrue(TEXT("The front extends while the base stays planted"),
            FVector::Dist(Resting, Ring(192)) > 70 && Ring(32).Equals(Base, 3));
        const double Pause = Observe(40);
        const double Lean = Observe(100);
        AddInfo(FString::Printf(TEXT("Inspection centre distances %.1f, %.1f, %.1f cm"), Peek, Pause, Lean));
        TestTrue(TEXT("Hesitate then look closer without contact"),
            Pause > Peek + 50 && Lean < Peek && Lean > Arm->GripRadius);
        auto* Other = NewObject<UPursuitTentacleComponent>(Host);
        Other->SetupAttachment(Host->GetRootComponent());
        Other->SetRelativeLocation(FVector(450, -420, 0));
        Other->InspectionRate = 0.63f;
        Other->RegisterComponent();
        Other->Track(Goal);
        auto TickOther = [Other](float Seconds)
        {
            static_cast<UActorComponent*>(Other)->TickComponent(Seconds, LEVELTICK_All, &Other->PrimaryComponentTick);
        };
        TickOther(2);
        TestTrue(TEXT("Snap from an inspection"), Arm->Snap(ETentacleSnap::Grab));
        TestFalse(TEXT("A busy arm rejects a second cue"), Arm->Snap(ETentacleSnap::Spike));
        Observe(42);
        TestTrue(TEXT("Grab closes in under a second"), Arm->Phase == ETentaclePhase::Holding);
        TestTrue(TEXT("Two turns pass the same side at rising heights"),
            FVector::Dist2D(Ring(80), Ring(136)) < 2 && FVector::Dist2D(Ring(136), Ring(192)) < 2 &&
            Ring(192).Z > Ring(136).Z + 30 && Ring(136).Z > Ring(80).Z + 30);
        TestTrue(TEXT("Another arm stays ready to attack independently"), Other->Snap(ETentacleSnap::Axe));
        for (int32 I = 0; I < 62; ++I) TickOther(1.f/60);
        TestTrue(TEXT("Axe and grab use separate attack clocks"),
            Other->Phase == ETentaclePhase::Striking && Arm->Phase == ETentaclePhase::Holding);
        TickOther(2);
        TestTrue(TEXT("Thrust across a held grip"), Other->Snap(ETentacleSnap::Spike));
        TickOther(0.9f);
        const double Below = Other->GetTipLocation().Z;
        Other->bAvoidSiblingArms = false;
        TickOther(0.01f);
        TestTrue(TEXT("Sibling avoidance routes the thrust under the grip"),
            Below + 30 < Other->GetTipLocation().Z && Arm->Phase == ETentaclePhase::Holding);
        Other->Retract();
        TickOther(2);
        TestTrue(TEXT("Releasing one arm leaves the other holding"),
            Other->Phase == ETentaclePhase::Hidden && Arm->Target == Goal);
        Other->DestroyComponent();
        const FVector Grip = Ring(166) - Goal->GetActorLocation();
        Goal->AddActorWorldOffset(FVector(65, 25, 90));
        Observe(12);
        TestTrue(TEXT("Grab follows a moving actor"), Grip.Equals(Ring(166) - Goal->GetActorLocation(), 0.1));
        Observe(140);
        TestTrue(TEXT("Release resumes watching"), Arm->Snap(ETentacleSnap::Spike));
        Observe(54);
        const FVector Through = Ring(192) - Goal->GetActorLocation();
        TestTrue(TEXT("Spike extends beyond the far side of the target"), Through.X > 150 &&
            Arm->Phase == ETentaclePhase::Striking && Radius(155) < 9 && Radius(155) > 4);
        const double Needle = Radius(155);
        Arm->SpikeFlare = 1;
        Observe(1);
        TestTrue(TEXT("Flare broadens the active spike"), Radius(155) > 2 * Needle);
        Observe(96);
        TestTrue(TEXT("Axe after spike"), Arm->Snap(ETentacleSnap::Axe));
        Observe(48);
        const double Raised = Ring(192).Z;
        auto BladeHeight = [Mesh](int32 Index = 173)
        {
            FBox Bounds(ForceInit);
            for (int32 J = 0; J < 12; ++J)
                Bounds += Mesh->GetProcMeshSection(0)->ProcVertexBuffer[Index*13+J].Position;
            return Bounds.GetSize().Z;
        };
        const double Blade = BladeHeight();
        Observe(24);
        AddInfo(FString::Printf(TEXT("Snap blade height %.1f cm, swing %.1f cm"), Blade, Raised - Ring(192).Z));
        TestTrue(TEXT("Blade grows and sweeps down"), Blade > 90 && Raised - Ring(192).Z > 145);
        Observe(90);
        TestTrue(TEXT("Arm returns to a taper and stays on target"), BladeHeight() < 20 &&
            Arm->Phase == ETentaclePhase::Tracking && Arm->Target == Goal);
        TestTrue(TEXT("Cluster instead of axe"), Arm->Snap(ETentacleSnap::Barbs));
        Observe(70);
        for (int32 Peak = 149; Peak < 192; Peak += 10)
            TestTrue(TEXT("Separate barbs"), BladeHeight(Peak) > BladeHeight(Peak - 4) + 20);
        Observe(90);
        Step(3);
        Observe(210);
        const FVector Tracked = Ring(192);
        Arm->Strike(Goal);
        Step(1.f/60);
        TestTrue(TEXT("Wind-up starts from the tracked pose without withdrawing"),
            Arm->Phase == ETentaclePhase::Windup && Ring(192).Equals(Tracked, 1));
        for (int32 I = 1; I < 85; ++I) Step(1.f/60);
        TestTrue(TEXT("A strike from tracking still reaches the surface"),
            Arm->Phase == ETentaclePhase::Striking &&
            FMath::IsNearlyEqual(FVector::Dist(Ring(192), Goal->GetActorLocation()), 80., 0.01));
        Arm->Pursue(Goal);
    }
    auto* Floor = World->SpawnActor<AActor>();
    auto* Box = NewObject<UBoxComponent>(Floor);
    Floor->SetRootComponent(Box);
    Box->SetBoxExtent(FVector(500, 500, 20));
    Box->SetCollisionProfileName(TEXT("BlockAll"));
    Box->RegisterComponent();
    Floor->SetActorLocation(Root - FVector(0, 0, 20));
    Arm->Thickness = 45;
    Arm->Guides.Reset();
    Goal->SetActorLocation(Root + FVector(0, 0, 1100));
    Step(3);
    TestTrue(TEXT("Thick arm clears a flush socket during a vertical reach"),
        Arm->Phase == ETentaclePhase::Reached && Arm->GetTipLocation().Equals(Goal->GetActorLocation(), 0.01));
    Floor->Destroy();
    Goal->Destroy();
    Guide->Destroy();
    Host->Destroy();
    return true;
}
#endif
