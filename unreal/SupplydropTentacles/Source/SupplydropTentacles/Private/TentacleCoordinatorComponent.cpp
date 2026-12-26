#include "TentacleCoordinatorComponent.h"
#include "PursuitTentacleComponent.h"
#include "Engine/World.h"
#include "GameFramework/Pawn.h"
#include "Kismet/GameplayStatics.h"

UTentacleCoordinatorComponent::UTentacleCoordinatorComponent()
{
    PrimaryComponentTick.bCanEverTick = true;
    PrimaryComponentTick.TickGroup = TG_PostPhysics;
}

void UTentacleCoordinatorComponent::Hunt(AActor* Actor)
{
    if (IsValid(Actor) && Actor == Target && Player == INDEX_NONE) return;
    Disengage();
    if (!IsValid(Actor)) return;
    Target = Actor;
    Previous = Target->GetActorLocation();
}

void UTentacleCoordinatorComponent::HuntPlayer(int32 PlayerIndex)
{
    if (Player == PlayerIndex && Player != INDEX_NONE) return;
    Disengage();
    Player = FMath::Max(0, PlayerIndex);
}

void UTentacleCoordinatorComponent::Replan()
{
    bReplan = true;
}

void UTentacleCoordinatorComponent::ReleaseArms()
{
    for (const FOrder& Order : Orders)
        if (auto* Arm = Order.Arm.Get())
        {
            Arm->RemoveTickPrerequisiteComponent(this);
            Arm->Retract();
        }
    Orders.Reset();
}

void UTentacleCoordinatorComponent::Disengage()
{
    ReleaseArms();
    Target = nullptr;
    Player = INDEX_NONE;
    bReplan = true;
    Heading = FVector::ZeroVector;
}

void UTentacleCoordinatorComponent::EndPlay(const EEndPlayReason::Type Reason)
{
    Disengage();
    Super::EndPlay(Reason);
}

void UTentacleCoordinatorComponent::TickComponent(float DeltaTime, ELevelTick TickType, FActorComponentTickFunction* Tick)
{
    Super::TickComponent(DeltaTime, TickType, Tick);
    if (Player != INDEX_NONE)
    {
        APawn* Pawn = UGameplayStatics::GetPlayerPawn(this, Player);
        if (Pawn != Target)
        {
            const int32 Index = Player;
            Hunt(Pawn);
            Player = Index;
        }
    }
    if (!IsValid(Target))
    {
        if (Orders.Num()) ReleaseArms();
        return;
    }

    const FVector Here = Target->GetActorLocation();
    const FVector Movement = (Here - Previous) / FMath::Max(0.001f, DeltaTime);
    Previous = Here;
    // Retain the last direction at rest. Scripted movement may report no velocity.
    const FVector Velocity = Target->GetVelocity().Size2D() > 10 ? Target->GetVelocity() : Movement;
    if (Velocity.Size2D() > 10) Heading = Velocity.GetSafeNormal2D();
    if (Heading.IsZero()) Heading = (Here - GetOwner()->GetActorLocation()).GetSafeNormal2D();
    if (Heading.IsZero()) Heading = FVector::ForwardVector;

    Remaining -= DeltaTime;
    if (bReplan || Remaining <= 0)
    {
        Assign(Velocity.Size2D());
        Remaining = FMath::Max(0.1f, DecisionInterval);
        bReplan = false;
    }

    for (const FOrder& Order : Orders)
    {
        auto* Arm = Order.Arm.Get();
        if (!Arm) { Replan(); continue; }
        // A change of role or lane winds the previous pose back before extending again.
        const bool Same = Arm->Target == Target && Arm->bGuardingLane == Order.bGuard &&
            (!Order.bGuard || (Arm->LaneStart.Equals(Order.Start) && Arm->LaneEnd.Equals(Order.End)));
        if (!Same && Arm->Length > 0) Arm->Retract();
        else if (Order.bGuard) Arm->GuardLane(Target, Order.Start, Order.End, bBlockPawns);
        else if (!Same) Arm->Pursue(Target);
    }
}

void UTentacleCoordinatorComponent::Assign(double Speed)
{
    TArray<UPursuitTentacleComponent*> Free;
    auto Recruit = [&](AActor* Host)
    {
        if (!IsValid(Host) || Host == Target) return;
        TInlineComponentArray<UPursuitTentacleComponent*> Arms(Host);
        for (auto* Arm : Arms)
            if (IsValid(Arm) && Arm->IsRegistered() && Arm->IsComponentTickEnabled() &&
                (ArmTag.IsNone() || Arm->ComponentHasTag(ArmTag))) Free.AddUnique(Arm);
    };
    Recruit(GetOwner());
    for (AActor* Host : AdditionalHosts) Recruit(Host);

    const FVector Here = Target->GetActorLocation();
    TArray<FOrder> Next;
    // Prefer an established hunter to avoid breaking a grip when another arm moves closer.
    while (Free.Num() && Next.Num() < Hunters)
    {
        auto Score = [&](UPursuitTentacleComponent* Arm)
        {
            double Time = FVector::Dist(Here, Arm->GetComponentLocation()) / FMath::Max(1.f, Arm->Speed);
            if (Arm->Phase == ETentaclePhase::Blocked) Time += 10000;
            else if (Arm->Target == Target && !Arm->bGuardingLane) Time -= 1000;
            return Time;
        };
        auto* Best = Free[0];
        for (auto* Arm : Free)
            if (Score(Arm) < Score(Best)) Best = Arm;
        Next.Add({Best});
        Free.RemoveSingle(Best);
    }

    struct FLane { FVector Center, Across; };
    TArray<FLane> Lanes;
    if (Exits.Num())
    {
        for (AActor* Exit : Exits)
            if (IsValid(Exit)) Lanes.Add({Exit->GetActorLocation(), Exit->GetActorRightVector()});
        const FVector Ahead = Here + Heading * FMath::Min(Speed * Prediction, 2. * StandOff);
        Lanes.StableSort([Ahead](const FLane& A, const FLane& B)
        {
            return FVector::DistSquared(A.Center, Ahead) < FVector::DistSquared(B.Center, Ahead);
        });
    }
    else
    {
        const double Base = FMath::Max(1.f, StandOff);
        const double Distance = Base + FMath::Clamp(Speed * Prediction, 0., Base);
        const int32 Count = Free.Num();
        // Leave an opening behind the victim. Select front first, then alternate sides.
        for (int32 I = 0; I < Count; ++I)
        {
            const double Angle = ((I+1)/2) * (I%2 ? -1 : 1) * 360. / (Count+1);
            const FVector Direction = Heading.RotateAngleAxis(Angle, FVector::UpVector);
            Lanes.Add({Here + Direction * Distance, FVector::CrossProduct(FVector::UpVector, Direction)});
        }
    }

    const double Half = FMath::Max(1.f, LaneWidth) * 0.5;
    FCollisionQueryParams Query(SCENE_QUERY_STAT(EscapeLane), false, Target);
    Query.AddIgnoredActor(GetOwner());
    for (AActor* Host : AdditionalHosts) if (IsValid(Host)) Query.AddIgnoredActor(Host);

    Lanes.RemoveAll([&](const FLane& Lane)
    {
        return GetWorld()->LineTraceTestByChannel(Here, Lane.Center, ECC_Visibility, Query);
    });

    // In open space move only one established guard per decision. Keep a guard
    // in the victim's immediate path even if prediction moves the goal beyond it.
    if (!bReplan && Exits.IsEmpty() && Lanes.Num())
    {
        UPursuitTentacleComponent* Move = nullptr;
        double Worst = Half * 0.5;
        for (const auto& Old : Orders)
        {
            auto* Arm = Old.Arm.Get();
            if (!Old.bGuard || !Free.Contains(Arm)) continue;
            if (Arm->Phase != ETentaclePhase::Guarding) continue;
            const FVector Center = (Old.Start + Old.End) * 0.5;
            const FVector ToLane = Center - Here;
            const double Ahead = FVector::DotProduct(ToLane, Heading);
            if (Ahead > 0 && Ahead < StandOff && (ToLane - Heading * Ahead).Size() < Half) continue;
            double Miss = TNumericLimits<double>::Max();
            for (const auto& Lane : Lanes) Miss = FMath::Min(Miss, FVector::Dist(Center, Lane.Center));
            if (Miss > Worst) { Worst = Miss; Move = Arm; }
        }
        for (const auto& Old : Orders)
        {
            auto* Arm = Old.Arm.Get();
            if (!Old.bGuard || !Free.Contains(Arm) || Arm == Move || Arm->Phase == ETentaclePhase::Blocked) continue;
            Next.Add(Old);
            Free.RemoveSingle(Arm);
        }
    }

    for (const FLane& Lane : Lanes)
    {
        if (Free.IsEmpty()) break;
        const FVector A = Lane.Center - Lane.Across * Half;
        const FVector B = Lane.Center + Lane.Across * Half;
        if (Next.ContainsByPredicate([&](const FOrder& Order)
            { return Order.bGuard && FVector::Dist((Order.Start + Order.End) * 0.5, Lane.Center) < Half; })) continue;

        UPursuitTentacleComponent* Best = nullptr;
        double Cost = TNumericLimits<double>::Max();
        for (auto* Arm : Free)
        {
            const FVector Root = Arm->GetComponentLocation();
            const double Run = FMath::Min(FVector::Dist(Root, A), FVector::Dist(Root, B)) + Half * 2;
            if (Run > Arm->MaxLength) continue;
            double Estimate = Run / FMath::Max(1.f, Arm->Speed);
            if (Arm->Phase == ETentaclePhase::Blocked) Estimate += 10000;
            if (Arm->bGuardingLane)
                Estimate += FVector::Dist((Arm->LaneStart + Arm->LaneEnd) * 0.5, Lane.Center) / 100;
            if (Estimate < Cost) { Best = Arm; Cost = Estimate; }
        }
        if (!Best) continue;
        const bool Reverse = FVector::DistSquared(Best->GetComponentLocation(), B) < FVector::DistSquared(Best->GetComponentLocation(), A);
        FOrder Order{Best, true, Reverse ? B : A, Reverse ? A : B};
        if (!bReplan)
        {
            const auto* Old = Orders.FindByPredicate([Best](const FOrder& O) { return O.Arm == Best; });
            if (Old && Old->bGuard && (Best->Phase == ETentaclePhase::Retracting ||
                Best->Phase == ETentaclePhase::Pursuing))
                Order = *Old;
        }
        Next.Add(Order);
        Free.RemoveSingle(Best);
    }

    for (const auto& Old : Orders)
        if (auto* Arm = Old.Arm.Get(); Arm && !Next.ContainsByPredicate([Arm](const FOrder& O) { return O.Arm == Arm; }))
        {
            Arm->RemoveTickPrerequisiteComponent(this);
            Arm->Retract();
        }
    for (const auto& Order : Next) Order.Arm->AddTickPrerequisiteComponent(this);
    Orders = MoveTemp(Next);
}
