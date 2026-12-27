#include "PursuitTentacleComponent.h"
#include "Components/BoxComponent.h"
#include "Components/CapsuleComponent.h"
#include "Components/SphereComponent.h"
#include "Engine/World.h"
#include "GameFramework/Pawn.h"
#include "Kismet/GameplayStatics.h"
#include "Materials/MaterialInterface.h"
#include "ProceduralMeshComponent.h"
#include "UObject/ConstructorHelpers.h"

IMPLEMENT_MODULE(FDefaultModuleImpl, SupplydropTentacles)

UPursuitTentacleComponent::UPursuitTentacleComponent()
{
    PrimaryComponentTick.bCanEverTick = true;
    PrimaryComponentTick.TickGroup = TG_PostPhysics;
    static ConstructorHelpers::FObjectFinder<UMaterialInterface> Abyss(TEXT("/SupplydropTentacles/M_Abyss.M_Abyss"));
    Skin = Abyss.Object;
}

void UPursuitTentacleComponent::BeginPlay()
{
    Super::BeginPlay();
    if (GetNetMode() == NM_DedicatedServer) return;

    Surface = NewObject<UProceduralMeshComponent>(GetOwner());
    Surface->SetupAttachment(this);
    Surface->SetCollisionEnabled(ECollisionEnabled::NoCollision);
    Surface->SetCanEverAffectNavigation(false);
    Surface->RegisterComponent();
}

void UPursuitTentacleComponent::EndPlay(const EEndPlayReason::Type Reason)
{
    ClearLane();
    if (IsValid(Barrier)) Barrier->DestroyComponent();
    Barrier = nullptr;
    if (IsValid(Surface)) Surface->DestroyComponent();
    Surface = nullptr;
    Super::EndPlay(Reason);
}

void UPursuitTentacleComponent::SetTarget(AActor* Actor)
{
    if (Target == Actor) return;
    ClearLane();
    Target = Actor;
    SnapTime = -1;
    Trail.Reset();
    Approach = FVector::ZeroVector;
    if (Actor) Length = 0;
}

void UPursuitTentacleComponent::Pursue(AActor* Actor)
{
    ClearLane();
    SnapTime = -1;
    if (Actor) AimMode = EAim::None;
    Player = INDEX_NONE;
    SetTarget(IsValid(Actor) && Actor != GetOwner() ? Actor : nullptr);
}

void UPursuitTentacleComponent::Track(AActor* Actor)
{
    StartAim(Actor, EAim::Track);
}

bool UPursuitTentacleComponent::Snap(ETentacleSnap Action)
{
    if (AimMode != EAim::Track || !IsValid(Target) || Phase != ETentaclePhase::Tracking || SnapTime >= 0)
        return false;
    SnapAction = Action;
    SnapTime = 0;
    GripHeading = (Target->GetActorLocation() + TargetOffset - GetComponentLocation()).GetSafeNormal2D(
        UE_SMALL_NUMBER, FVector::ForwardVector);
    return true;
}

void UPursuitTentacleComponent::Strike(AActor* Actor)
{
    StartAim(Actor, EAim::Strike);
}

void UPursuitTentacleComponent::StartAim(AActor* Actor, EAim Mode)
{
    if (AimMode == Mode && Actor == Target && IsValid(Actor)) return;
    bStrikeFromTrack = Mode == EAim::Strike && AimMode == EAim::Track &&
        Phase == ETentaclePhase::Tracking && Actor == Target;
    Pursue(Actor);
    if (!Target) return;
    AimMode = Mode;
    StrikeTime = bStrikeFromTrack ? 0 : -1;
    if (!bStrikeFromTrack) Length = 0;
    Trail.Reset();
    Approach = FVector::ZeroVector;
}

void UPursuitTentacleComponent::FollowPlayer(int32 PlayerIndex)
{
    ClearLane();
    AimMode = EAim::None;
    SnapTime = -1;
    Player = FMath::Max(0, PlayerIndex);
}

void UPursuitTentacleComponent::Retract()
{
    Pursue(nullptr);
}

void UPursuitTentacleComponent::ClearLane()
{
    if (!bGuardingLane) return;
    bGuardingLane = false;
    UpdateBarrier(false);
}

void UPursuitTentacleComponent::GuardLane(AActor* Actor, FVector Start, FVector End, bool bBlockPawns)
{
    if (!IsValid(Actor) || Actor == GetOwner() || Start.Equals(End))
    {
        Retract();
        return;
    }
    if (!bGuardingLane || Actor != Target || !LaneStart.Equals(Start) || !LaneEnd.Equals(End))
    {
        Pursue(Actor);
        Trail.Reset();
        Approach = FVector::ZeroVector;
        Length = 0;
        bGuardingLane = true;
        LaneStart = Start;
        LaneEnd = End;
    }
    bSolidRequested = bBlockPawns;
    if (!bBlockPawns) UpdateBarrier(false);
}

bool UPursuitTentacleComponent::IsLaneSolid() const
{
    return IsValid(Barrier) && Barrier->GetCollisionEnabled() != ECollisionEnabled::NoCollision;
}

void UPursuitTentacleComponent::UpdateBarrier(bool bDeployed)
{
    if (!bDeployed || !bSolidRequested)
    {
        if (IsLaneSolid()) Barrier->SetCollisionEnabled(ECollisionEnabled::NoCollision);
        return;
    }
    if (IsLaneSolid()) return;

    // Never materialize a barrier inside a pawn. Retry when the lane clears.
    const FVector Axis = LaneEnd - LaneStart;
    const FVector Center = (LaneEnd + LaneStart) * 0.5;
    const FQuat Rotation = Axis.Rotation().Quaternion();
    const double Radius = FMath::Max(1.f, Thickness) * 0.65;
    const FVector Extent(Axis.Size() * 0.5, Radius, Radius);
    if (GetWorld()->OverlapAnyTestByObjectType(Center, Rotation, FCollisionObjectQueryParams(ECC_Pawn),
        FCollisionShape::MakeBox(Extent))) return;

    if (!IsValid(Barrier))
    {
        Barrier = NewObject<UBoxComponent>(GetOwner());
        Barrier->SetAbsolute(true, true, true);
        Barrier->SetCollisionEnabled(ECollisionEnabled::NoCollision);
        Barrier->SetCollisionObjectType(ECC_WorldDynamic);
        Barrier->SetCollisionResponseToAllChannels(ECR_Ignore);
        Barrier->SetCollisionResponseToChannel(ECC_Pawn, ECR_Block);
        Barrier->SetCanEverAffectNavigation(false);
        Barrier->SetGenerateOverlapEvents(false);
        Barrier->RegisterComponent();
    }
    Barrier->SetBoxExtent(Extent, false);
    Barrier->SetWorldLocationAndRotation(Center, Rotation);
    Barrier->SetCollisionEnabled(ECollisionEnabled::QueryOnly);
}

FVector UPursuitTentacleComponent::GetTipLocation() const
{
    return Length > 0 && Path.Num() ? Path.Last() : GetComponentLocation();
}

void UPursuitTentacleComponent::TickComponent(float DeltaTime, ELevelTick TickType, FActorComponentTickFunction* Tick)
{
    Super::TickComponent(DeltaTime, TickType, Tick);
    if (Player != INDEX_NONE)
    {
        APawn* Pawn = UGameplayStatics::GetPlayerPawn(this, Player);
        SetTarget(IsValid(Pawn) && Pawn != GetOwner() ? Pawn : nullptr);
    }
    else if (!IsValid(Target)) SetTarget(nullptr);

    if (!Target && Phase == ETentaclePhase::Hidden) return;
    if (AimMode == EAim::Strike && Target && StrikeTime >= 0)
    {
        StrikeTime += DeltaTime;
        if (StrikeTime >= 2.55) Retract();
    }
    if (SnapTime >= 0)
    {
        SnapTime += DeltaTime;
        if (SnapTime >= (SnapAction == ETentacleSnap::Grab ? 3.02 : 2.36)) SnapTime = -1;
    }
    ETentaclePhase Next = Advance(DeltaTime);
    if (Next == ETentaclePhase::Hidden) AimMode = EAim::None;
    if (bGuardingLane) UpdateBarrier(Next == ETentaclePhase::Guarding);
    if (Surface) DrawArm();
    if (Next != Phase)
    {
        Phase = Next;
        OnPhaseChanged.Broadcast(Phase, Target);
    }
}

void UPursuitTentacleComponent::ShapeApproach(TArray<FVector>& Knots, float DeltaTime)
{
    // Drop duplicate guides and merge straight trail samples so a run of
    // short steps can contribute its full length to a wide turn.
    int32 N = 1;
    for (int32 I = 1; I < Knots.Num(); ++I)
    {
        const FVector P = Knots[I];
        if (P.Equals(Knots[N-1], 0.01)) continue;
        if (N > 1 && FVector::DotProduct((P - Knots[N-1]).GetSafeNormal(),
            (Knots[N-1] - Knots[N-2]).GetSafeNormal()) > 0.99999) --N;
        Knots[N++] = P;
    }

    Path.Reset();
    Path.Add(Knots[0]);
    double Total = 0;
    auto LineTo = [&](const FVector& End)
    {
        const FVector Start = Path.Last();
        const double Distance = FVector::Dist(Start, End);
        if (Distance < 0.001) return;
        // Long straight sections also need samples for the travelling wave.
        const int32 Steps = (WaveHeight > 0 || MotionWeight > 0) ? FMath::Clamp(FMath::CeilToInt(Distance / 28), 1, 256) : 1;
        for (int32 I = 1; I <= Steps; ++I)
            Path.Add(FMath::Lerp(Start, End, double(I) / Steps));
        Total += Distance;
    };
    for (int32 I = 1; I + 1 < N; ++I)
    {
        const FVector Corner = Knots[I];
        const FVector In = Corner - Knots[I-1], Out = Knots[I+1] - Corner;
        const FVector U = In.GetSafeNormal(), V = Out.GetSafeNormal();
        const double Angle = FMath::Acos(FVector::DotProduct(U, V));
        // A circular fillet touches both legs at the same distance from the
        // corner. Share each inner leg with its neighbour. Keep the mount clear.
        const double Tangent = tan(Angle * 0.5);
        const double Before = I == 1 ? In.Size() - Thickness - 2 : In.Size() * 0.49;
        const double After = Out.Size() * (I == N-2 ? 0.99 : 0.49);
        const double Trim = FMath::Min3(Before, After, Tangent * FMath::Max(1.f, BendRadius));
        if (Trim < 0.01 || Angle > UE_DOUBLE_PI - 0.001)
        {
            LineTo(Corner);
            continue;
        }
        const FVector Begin = Corner - U * Trim;
        LineTo(Begin);
        const FVector Normal = FVector::CrossProduct(U, V).GetSafeNormal();
        const FVector Radius = FVector::CrossProduct(U, Normal) * (Trim / Tangent);
        const int32 Steps = FMath::CeilToInt(Angle / 0.105);
        for (int32 J = 1; J <= Steps; ++J)
            LineTo(Begin + FQuat(Normal, Angle * J / Steps).RotateVector(Radius) - Radius);
    }
    LineTo(Knots[N-1]);

    DeformBody(Total, DeltaTime);
}

// Both the spring chain and the skin sample the path in increasing distance order.
namespace
{
    struct FArmPathCursor
    {
        const TArray<FVector>& Points;
        int32 Edge = 1;
        double Start = 0;
        double Span = FVector::Dist(Points[0], Points[1]);

        FVector Sample(double At)
        {
            while (Edge + 1 < Points.Num() && At > Start + Span)
            {
                Start += Span;
                ++Edge;
                Span = FVector::Dist(Points[Edge-1], Points[Edge]);
            }
            const double T = Span > 0 ? FMath::Clamp((At - Start) / Span, 0., 1.) : 0;
            return FMath::Lerp(Points[Edge-1], Points[Edge], T);
        }
    };
}

FVector UPursuitTentacleComponent::FBodySpring::Follow(FVector Next, float Frequency, float DeltaTime, double Limit)
{
    // Aim at the midpoint of this tick's motion to limit frame-rate bias.
    FMath::SpringDamper(Position, Velocity, (Goal + Next) * 0.5,
        FVector::ZeroVector, DeltaTime, Frequency, 0.64f);
    Goal = Next;
    return (Position - Goal).GetClampedToMaxSize(Limit);
}

void UPursuitTentacleComponent::DeformBody(double Total, float DeltaTime, double Tracking)
{
    Wrist = Total;
    const double Weight = AimMode != EAim::None ? 0 : FMath::Clamp(MotionWeight, 0.f, 1.f);
    if (Weight == 0 || Length == 0 || DeltaTime > 0.25f) Springs.Reset();
    if (Total < 0.01 || (WaveHeight <= 0 && Weight == 0)) return;

    // Route vertices come and go as turns change. Track a fixed set of
    // fractions along the lead so momentum survives those changes.
    constexpr int32 Spans = 16;
    FVector Lag[Spans + 1];
    const double Sag = FMath::Min(55., FVector::Dist2D(Path[0], Path.Last()) * 0.055);
    if (Weight > 0)
    {
        const bool bInitialize = Springs.IsEmpty();
        Springs.SetNum(Spans + 1);
        FArmPathCursor Cursor{Path};
        for (int32 I = 0; I <= Spans; ++I)
        {
            const double U = double(I) / Spans;
            const FVector Goal = Cursor.Sample(Total * U);
            FBodySpring& Spring = Springs[I];
            if (bInitialize) Spring = {Goal, Goal, FVector::ZeroVector};
            Lag[I] = Spring.Follow(Goal, 1.65f - 0.65f * float(U), DeltaTime, FMath::Min(140., Total * 0.12));
        }
    }

    Wrist = 0;
    double Along = 0;
    FVector Previous = Path[0];
    const double Offset = FMath::DegreesToRadians(WavePhase);
    const double Time = GetWorld()->GetTimeSeconds();
    const double Spread = FMath::Clamp(WaveSpread, 0.f, 1.f);
    for (int32 I = 1; I < Path.Num(); ++I)
    {
        Along += FVector::Dist(Previous, Path[I]);
        Previous = Path[I];
        if (I + 1 < Path.Num())
        {
            const double Fade = FMath::SmoothStep(35., 330., FMath::Min(Along, Total - Along));
            if (Weight > 0)
            {
                const double U = Along / Total;
                const double X = U * Spans;
                const int32 J = FMath::Clamp(FMath::RoundToInt(X), 1, Spans - 1);
                // A quadratic spline avoids elbows between the spring samples.
                const double T = FMath::Clamp(X - J, -0.5, 0.5);
                const FVector Drift = Lag[J-1] * (0.5 * FMath::Square(0.5 - T))
                    + Lag[J] * (0.75 - T*T) + Lag[J+1] * (0.5 * FMath::Square(0.5 + T));
                Path[I] += (Drift - FVector::UpVector * (Sag * FMath::Square(sin(UE_DOUBLE_PI * U)))) * (Fade * Weight);
            }
            if (WaveHeight > 0)
            {
                // Let the small travelling wave follow the tip back toward the body.
                const double D = FMath::Lerp(Along, Total - Along, Tracking);
                const double A = D / 135 - 3 * Time + Offset;
                Path[I] += FVector(Spread * cos(A), Spread * sin(D / 185 - 2.2 * Time + Offset), sin(A)) * (WaveHeight * Fade);
            }
        }
        Wrist += FVector::Dist(Path[I-1], Path[I]);
    }
}

// The neck keeps aiming at the target as the shoulder draws back. The
// head releases after the shoulder, then compresses before the recoil.
void UPursuitTentacleComponent::ShapeAim(FVector Center, FVector Contact, float DeltaTime)
{
    const double T = FMath::Max(0., StrikeTime);
    const double Head = FMath::Clamp(HeadWeight, 0.f, 1.f);
    const double Load = FMath::SmoothStep(0., 0.85, T);
    const double Release = FMath::SmoothStep(1. + 0.11 * Head, 1.375, T);
    const double Return = FMath::SmoothStep(1.5, 2.22, T);
    const double Draw = Load * (1 - Release);
    const double Reach = Release * (1 - Return);
    const double Recoil = Head * sin(UE_DOUBLE_PI * Return) * (1 - FMath::SmoothStep(2., 2.22, T));
    const FVector Root = GetComponentLocation();
    const FVector Up = GetUpVector();
    const FVector Span = Contact - Root;
    const double Size = FMath::Min(Span.Size(), 650.);
    // Keep the wind-up on the same side when the target crosses above the socket.
    if (StrikeTime < 0)
        AimSide = FVector::CrossProduct(Up, Span.GetSafeNormal()).GetSafeNormal(UE_SMALL_NUMBER, GetRightVector());
    const FVector Side = AimSide;
    const FVector Forward = FVector::CrossProduct(Side, Up);
    const FVector Ready = Root + Span * (0.54 - (0.21 + 0.09 * Head) * Draw)
        + Size * (Up * (0.24 + 0.29 * Draw - 0.09 * Head - 0.13 * Recoil)
            + Side * (0.07 + 0.21 * Draw + 0.12 * Recoil));
    const double Brace = Load * (1 - FMath::SmoothStep(0.88, 1.32, T));
    const double Weight = FMath::Clamp(MotionWeight, 0.f, 1.f);
    const bool Reset = Length == 0 || DeltaTime > 0.25f;
    if (Reset) AimSpring = {Center, Center, FVector::ZeroVector};
    const bool Still = FVector::Dist(AimSpring.Goal, Center) <= 35 * DeltaTime;
    const FVector Lag = AimSpring.Follow(Center, 1.25f, DeltaTime, Size * 0.16);
    const FVector Tip = FMath::Lerp(Ready, Contact, Reach);
    const FVector A = Root + Size * (Up * (0.62 + 0.42 * Brace)
        - Side * (0.22 + 0.22 * Brace) - Forward * (0.31 * Brace))
        + (Lag - FVector::UpVector * (0.13 * Size)) * Weight;
    const FVector B = Tip - (Center - Tip).GetSafeNormal() * (Size * (0.19 + 0.13 * Reach));

    const double Tracking = (AimMode == EAim::Track || bStrikeFromTrack) ? 1 - Load : 0;
    const FVector Base = Root + Up * 132;
    const FVector Shoulder = Root + Up * 260 - GetRightVector() * 45;
    FVector Arch, Neck, End;
    if (Tracking > 0)
    {
        if (Reset) LookGoal = Look = FVector::ZeroVector;
        if (AimMode == EAim::Track)
        {
            // A moving target interrupts the inspection. Hold the last look
            // during a handoff to Strike so the wind-up starts in place.
            StillTime = Still && !Reset && Phase == ETentaclePhase::Tracking ? StillTime + DeltaTime * FMath::Clamp(InspectionRate, 0.25f, 2.f) : 0;
            const double Time = FMath::Fmod(StillTime, 5.5);
            const double Peek = FMath::SmoothStep(0.25, 1., Time) - FMath::SmoothStep(1.32, 1.7, Time);
            const double Lean = FMath::SmoothStep(1.95, 3.18, Time) - FMath::SmoothStep(4., 5.35, Time);
            const double Tilt = FMath::SmoothStep(1.45, 2.48, Time) - FMath::SmoothStep(3., 4.85, Time);
            const FVector Gesture(0.2 * Peek + 0.29 * Lean, 0.12 * Tilt - 0.08 * Peek, -0.17 * Tilt);
            const double Response = 1. - exp(-10. * DeltaTime);
            LookGoal = FMath::Lerp(LookGoal, Gesture * FMath::Clamp(Curiosity, 0.f, 1.f), Response);
            Look = FMath::Lerp(Look, LookGoal, Response);
        }
        const FVector Intent = Span * (0.66 + Look.X) +
            Size * (Up * (0.13 - 0.09 * Head + Look.Y) + Side * (0.07 + Look.Z));
        End = Root + Intent + Lag * (0.36 * Head);
        const FVector Normal = (Center - Contact).GetSafeNormal();
        const double Gap = FVector::DotProduct(Contact - End, Normal);
        End += Normal * FMath::Min(0., Gap - Thickness);
        Neck = End - (Center - End).GetSafeNormal() * (FVector::Dist(End, Root) * 0.19);
        if (Reset) ArchSpring = {Intent, Intent, FVector::ZeroVector};
        const FVector Drift = ArchSpring.Follow(Intent, 0.69f, DeltaTime, 85.);
        Arch = Root + Intent * 0.5 + Drift * (0.76 * Weight)
            + Up * (175 - 60 * Weight) - GetRightVector() * 48;
    }
    Path.Reset();
    double Total = 0;
    constexpr int32 Segments = 96;
    for (int32 I = 0; I <= Segments; ++I)
    {
        const double U = double(I) / Segments, V = 1 - U;
        FVector Point = Root * (V*V*V) + A * (3*V*V*U) + B * (3*V*U*U) + Tip * (U*U*U);
        if (Tracking > 0)
        {
            // A quintic keeps both controls nearest the socket planted.
            const FVector Watch = Root * (V*V*V*V*V) + Base * (5*U*V*V*V*V)
                + Shoulder * (10*U*U*V*V*V) + Arch * (10*U*U*U*V*V)
                + Neck * (5*U*U*U*U*V) + End * (U*U*U*U*U);
            Point = FMath::Lerp(Point, Watch, Tracking);
        }
        Path.Add(Point);
        if (I) Total += FVector::Dist(Path[I-1], Path[I]);
    }
    DeformBody(Total, DeltaTime, Tracking);

    // Preserve material coordinates as the tip stretches. Map onto the
    // clipped length so a partial reach still ends exactly at the obstacle.
    TrackDistances.Reset();
    if (Tracking > 0 && Wrist > 0)
    {
        double Along = 0;
        for (int32 I = 0; I <= Segments; ++I)
        {
            if (I) Along += FVector::Dist(Path[I-1], Path[I]);
            TrackDistances.Add(FMath::Lerp(double(I) / Segments, Along / Wrist, Tracking));
        }
    }
}

// Start with the live tracking curve. Replace it progressively, then
// return to the same actor even if it moved during the attack.
void UPursuitTentacleComponent::ShapeSnap(FVector Center, double Radius, bool bSphere)
{
    const FVector Root = GetComponentLocation();
    const FVector Up = GetUpVector();
    const bool Grab = SnapAction == ETentacleSnap::Grab;
    const bool Axe = IsBlade();
    const double Finish = Grab ? 2.38 : 1.72;
    const double Blend = FMath::SmoothStep(0., Grab ? 0.23 : 0.45, SnapTime)
        * (1 - FMath::SmoothStep(Finish, Finish + 0.64, SnapTime));
    const double Close = FMath::Clamp((SnapTime - 0.2) / 0.46, 0., 1.);
    const double Grip = Close * Close * Close * (4 - 3 * Close) - FMath::SmoothStep(1.88, Finish, SnapTime);
    const int32 Count = FMath::Clamp(SnapTurns, 1, 3);
    const FVector Side = FVector::CrossProduct(GripHeading, FVector::UpVector);
    const double Outer = Radius + FMath::Max(1.f, Thickness) * 0.85;
    auto Coil = [&](double F)
    {
        const double Z = (2 * F - 1) * FMath::Min(Outer * 0.8, FMath::Max(37., Radius * 0.52));
        const double R = bSphere ? FMath::Sqrt(Outer * Outer - Z * Z) : Outer;
        const double A = F * Count * UE_TWO_PI;
        return Center + R * (Side * cos(A) + GripHeading * sin(A)) + FVector::UpVector * Z;
    };

    FVector End, Start, Handle;
    double Height = 410;
    if (Grab)
    {
        Start = End = Coil(0);
        Handle = Start - (Coil(0.001) - Start).GetSafeNormal() * 110;
        Height = FMath::Clamp(FVector::DotProduct(Start - Root, Up) + 235., 120., 410.);
    }
    else
    {
        const FVector Delta = Center - Root;
        const FVector Forward = FVector::VectorPlaneProject(Delta, Up).GetSafeNormal(UE_SMALL_NUMBER, GetForwardVector());
        const double Mass = FMath::Clamp(HeadWeight, 0.f, 1.f);
        const double Load = FMath::SmoothStep(0.38, 0.85, SnapTime);
        const double Drop = FMath::Clamp((SnapTime - 0.78 - 0.10 * Mass) / (0.35 - 0.10 * Mass), 0., 1.);
        const double Rebound = FMath::SmoothStep(1.13, 1.23, SnapTime) - FMath::SmoothStep(1.23, 1.35, SnapTime);
        const double Impact = FMath::SmoothStep(1.06, 1.21, SnapTime) - FMath::SmoothStep(1.24, 1.56, SnapTime);
        const double Hit = Axe ? pow(Drop, 1.6 + Mass) - FMath::SmoothStep(1.34 + 0.17 * Mass, 2.1, SnapTime) - 0.065 * Rebound
            : FMath::SmoothStep(0.57, 0.78, SnapTime) - FMath::SmoothStep(1.12, 1.56, SnapTime);
        const double Pull = FMath::Min(FVector::DotProduct(Delta, Forward) * 0.39, Radius + 92);
        End = Center + Forward * (Axe ? -84 - 44 * Load + 204 * Hit : -Pull + (Radius + 146 + Pull) * Hit);
        if (Axe)
        {
            End += Up * (Radius + 155 + 61 * Load - 186 * Hit - 18 * Mass * Impact)
                + FVector::CrossProduct(Up, Forward) * (55 * (Load - Hit));
            Height = 380 + 74 * Load - (72 + 95 * Mass) * Impact;
        }
        const FVector Spine = (Forward + Up * (Axe ? 0.27 + 0.64 * Load - 1.10 * Hit + 0.16 * Impact : 0)).GetSafeNormal();
        const double Run = FMath::Max(1., FVector::DotProduct(End - Root, Forward));
        if (!Axe) Height = FMath::Clamp(FVector::DotProduct(Delta, Up) + 0.52 * Run, 100., 285.);
        Start = End - Spine * FMath::Min(Axe ? 144. : 112., Run * 0.57);
        Handle = Start - Spine * FMath::Min(85., Run * 0.29);
    }
    const FVector Shoulder = Root + Up * Height;
    const double WrapFraction = (5. + Count) / 12.;
    const double Split = Grab ? 1 - WrapFraction * Grip : 0.75;
    for (int32 I = 0; I < Path.Num(); ++I)
    {
        const double U = double(I) / (Path.Num() - 1);
        const double A = FMath::Min(1., U / Split), B = 1 - A;
        FVector Point = Root * (B*B*B) + Shoulder * (3*B*B*A) + Handle * (3*B*A*A) + Start * (A*A*A);
        if (U > Split) Point = Grab ? Coil((U - Split) / WrapFraction) : FMath::Lerp(Start, End, (U - Split) * 4);
        Path[I] = FMath::Lerp(Path[I], Point, Blend);
        if (Grab) Path[I] -= GripHeading * (240 * Blend * (1 - Blend) * U*U*U);
    }
}

double UPursuitTentacleComponent::EdgeMorph() const
{
    if (SnapAction == ETentacleSnap::Grab) return 0;
    return FMath::SmoothStep(0.12, 0.56, SnapTime) - FMath::SmoothStep(1.56, 2.09, SnapTime);
}

// One-way priority avoids arms alternately pushing each other back. Preserve
// the grip and steer the whole front of the other arms before obstacle sweeps.
void UPursuitTentacleComponent::AvoidSiblings()
{
    auto Priority = [](const UPursuitTentacleComponent* Arm)
    {
        if (Arm->SnapTime < 0) return 3;
        return Arm->SnapAction == ETentacleSnap::Grab ? 0 : Arm->IsBlade() ? 2 : 1;
    };
    const int32 Rank = Priority(this);
    const double Sign = Rank == 1 ? -1. : 1.;
    double Shift = 0;
    if (bAvoidSiblingArms)
    {
        TInlineComponentArray<UPursuitTentacleComponent*> Arms(GetOwner());
        for (const auto* Other : Arms)
        {
            if (Other == this || Other->AimMode != EAim::Track || Other->Length <= 0 || !Other->bAvoidSiblingArms) continue;
            const int32 Peer = Priority(Other);
            if (Peer > Rank || (Peer == Rank && Other->GetUniqueID() > GetUniqueID())) continue;
            const double Width = FMath::Max(1.f, Thickness) + FMath::Max(1.f, Other->Thickness) + 5
                + (Rank == 1 ? 12 * FMath::Clamp(SpikeFlare, 0.f, 1.f) : 0)
                + (Peer == 1 ? 12 * FMath::Clamp(Other->SpikeFlare, 0.f, 1.f) : 0);
            const double Blade = Rank == 2 ? EdgeMorph() * 102 : 0;
            for (int32 I = Path.Num()/4; I < Path.Num(); ++I)
            {
                const double U = double(I) / (Path.Num()-1);
                const double Depth = U >= 0.75 ? Blade : 0;
                const double Reach = Width + Depth * 0.58;
                for (const FVector& Point : Other->Path)
                {
                    const double D2 = FVector::DistSquared2D(Point, Path[I]);
                    if (D2 >= FMath::Square(Reach + 42)) continue;
                    const double Need = Width + Depth - Sign * (Path[I].Z - Point.Z);
                    if (Need <= 0 || Need > Width + Depth + 160) continue;
                    const double Fade = 1 - FMath::SmoothStep(Reach, Reach + 42, FMath::Sqrt(D2));
                    Shift = FMath::Max(Shift, Need * Fade / FMath::SmoothStep(0.08, 0.53, U));
                }
            }
        }
    }
    if (Shift == 0 && SnapTime < 0) return;
    Wrist = 0;
    TrackDistances.Reset();
    for (int32 I = 0; I < Path.Num(); ++I)
    {
        Path[I].Z += Sign * Shift * FMath::SmoothStep(0.08, 0.53, double(I) / (Path.Num()-1));
        if (I) Wrist += FVector::Dist(Path[I-1], Path[I]);
        TrackDistances.Add(Wrist);
    }
    for (double& Distance : TrackDistances) Distance /= FMath::Max(0.001, Wrist);
}

double UPursuitTentacleComponent::AimGirth(double U) const
{
    const double Load = FMath::SmoothStep(0., 0.85, StrikeTime) * (1 - FMath::SmoothStep(0.95, 1.35, StrikeTime));
    const double Travel = FMath::SmoothStep(0.75, 1.42, StrikeTime);
    const double Pulse = FMath::SmoothStep(0.5, 0.86, StrikeTime) * (1 - FMath::SmoothStep(1.38, 1.6, StrikeTime));
    const double Impact = FMath::SmoothStep(1.31, 1.39, StrikeTime) * (1 - FMath::SmoothStep(1.42, 1.66, StrikeTime));
    auto Bell = [U](double At, double Width) { return FMath::Exp(-FMath::Square((U - At) / Width)); };
    const double Fade = 1 - FMath::SmoothStep(0.6, 0.82, U);
    const double Bulb = bBulbousTip ? (1.05 + 0.42 * Impact) * Bell(0.912, 0.066) : 0;
    return 1 + Bulb + Fade * (0.46 * Load * Bell(0.33, 0.2) + 0.55 * Pulse * Bell(0.12 + 0.61 * Travel, 0.118));
}

double UPursuitTentacleComponent::BuildRoute(double Step, double Width, float DeltaTime)
{
    const FVector Root = GetComponentLocation();
    TArray<FVector> Knots{ Root, Root + GetUpVector() * (6 * Width) };
    for (AActor* Guide : Guides)
        if (IsValid(Guide)) Knots.Add(Guide->GetActorLocation());

    if (bGuardingLane)
    {
        const FVector Axis = (LaneEnd - LaneStart).GetSafeNormal();
        const double Bend = FMath::Min(FMath::Max(5 * Width, double(BendRadius)), FVector::Dist(Knots.Last(), LaneStart) * 0.65);
        Knots.Add(LaneStart - Axis * Bend);
        Knots.Add(LaneStart);
        const double PreviousWrist = Wrist;
        ShapeApproach(Knots, DeltaTime);
        Path.Add(LaneEnd);
        // A wave in the body must not switch collision off on a deployed lane.
        const double Growth = Length + Step + (Phase == ETentaclePhase::Guarding && Length > 0 ? Wrist - PreviousWrist : 0);
        return FMath::Min(Growth, FMath::Max(1.f, MaxLength));
    }

    const FVector Center = Target->GetActorLocation() + TargetOffset;
    const auto* Capsule = Target->FindComponentByClass<UCapsuleComponent>();
    const auto* Sphere = GripRadius > 0 ? nullptr : Cast<USphereComponent>(Target->GetRootComponent());
    double Radius = GripRadius > 0 ? GripRadius : 40;
    if (Sphere) Radius = Sphere->GetScaledSphereRadius();
    else if (GripRadius <= 0 && Capsule) Radius = Capsule->GetScaledCapsuleRadius();
    if (AimMode != EAim::None)
    {
        const FVector Aim = Center - Root;
        const FVector Direction = Capsule ? Aim.GetSafeNormal2D(UE_SMALL_NUMBER, GetForwardVector()) : Aim.GetSafeNormal();
        ShapeAim(Center, Center - Direction * Radius, DeltaTime);
        if (SnapTime >= 0) ShapeSnap(Center, Radius, Sphere != nullptr);
        if (AimMode == EAim::Track) AvoidSiblings();
        return SnapTime < 0 && StrikeTime < 0 ? FMath::Min(Length + Step, double(MaxLength)) : FMath::Max(1.f, MaxLength);
    }
    Radius += Width * 0.8;
    // Freeze the approach once winding starts. Turning the pawn cannot spin the coil.
    if (!bWrapTarget) Approach = FVector::ZeroVector;
    if (Approach.IsZero())
    {
        if (Trail.IsEmpty() || FVector::Dist(Trail.Last(), Center) >= 40)
            Trail.Add(Center);
        double Remaining = FMath::Max(0.f, TrailLength);
        int32 First = Trail.Num();
        while (First > 0 && Trail.Num() - First < 64)
        {
            Remaining -= FVector::Dist(Trail[First-1], Trail.IsValidIndex(First) ? Trail[First] : Center);
            if (Remaining < 0) break;
            --First;
        }
        Trail.RemoveAt(0, First, EAllowShrinking::No);
    }
    int32 Used = Trail.Num();
    if (Approach.IsZero())
        while (Used > 0 && FVector::Dist(Trail[Used-1], Center) < (bWrapTarget ? Radius + 80 : 80)) --Used;
    Knots.Append(Trail.GetData(), Used);
    if (!bWrapTarget)
    {
        Knots.Add(Center);
        ShapeApproach(Knots, DeltaTime);
        return FMath::Min(Length + Step, FMath::Max(1.f, MaxLength));
    }
    const FVector Delta = (Center - Knots.Last()).GetSafeNormal2D();
    const FVector Heading = !Approach.IsZero() ? Approach : Delta.IsZero() ? FVector::ForwardVector : Delta;
    const FVector Side = FVector::CrossProduct(Heading, FVector::UpVector);
    const double Count = FMath::Clamp(Turns, 0.5f, 3.f);
    const double Pitch = Count * Width * 2.3;
    const double Rise = Sphere ? FMath::Min(Pitch, 1.3 * Radius) : Pitch;
    auto CoilPoint = [&](double F)
    {
        const double Z = (F - 0.5) * Rise;
        const double R = Sphere ? FMath::Sqrt(Radius * Radius - Z * Z) : Radius;
        const double Angle = F * Count * UE_TWO_PI;
        return Center + R * (Side * cos(Angle) + Heading * sin(Angle)) + FVector::UpVector * Z;
    };
    const FVector Entry = CoilPoint(0);
    const FVector EntryTangent = (CoilPoint(0.001) - Entry).GetSafeNormal();
    Knots.Add(Entry - EntryTangent * FMath::Min(Radius * 1.5, FVector::Dist(Knots.Last(), Entry) * 0.45));
    Knots.Add(Entry);
    const double PreviousWrist = Wrist;
    ShapeApproach(Knots, DeltaTime);
    const int32 Segments = FMath::CeilToInt(24 * Count);
    for (int32 I = 1; I <= Segments; ++I)
        Path.Add(CoilPoint(double(I) / Segments));

    // A moving victim carries the already wound part of the arm with it.
    const double Growth = Length + Step + (Approach.IsZero() ? 0 : Wrist - PreviousWrist);
    const double Budget = FMath::Min(Growth, FMath::Max(1.f, MaxLength));
    if (Budget > Wrist)
    {
        Approach = Heading;
        Trail.SetNum(Used, EAllowShrinking::No);
    }
    else Approach = FVector::ZeroVector;
    return Budget;
}

ETentaclePhase UPursuitTentacleComponent::Advance(float DeltaTime)
{
    // Integrate the speed ramp, including a tick that crosses into full speed.
    if (Length == 0 || (!Target && Phase != ETentaclePhase::Retracting)) RampTime = 0;
    const double Ramp = 0.24 * FMath::Clamp(MotionWeight, 0.f, 1.f);
    const double Ease = FMath::Clamp(Ramp - RampTime, 0., double(DeltaTime));
    const double Lost = Ease > 0 ? Ease * (1 - (RampTime + Ease * 0.5) / Ramp) : 0;
    RampTime += DeltaTime;
    const double Step = (DeltaTime - Lost) * FMath::Max(1.f, Speed);
    const double Width = FMath::Max(1.f, Thickness);
    const double Budget = Target ? BuildRoute(Step, Width, DeltaTime) : FMath::Max(0., Length - Step);
    if (!Target && Path.Num()) Path[0] = GetComponentLocation();

    FCollisionQueryParams Query(SCENE_QUERY_STAT(Tentacle), false, GetOwner());
    Query.AddIgnoredActor(Target);
    double Distance = 0;
    bool Blocked = false;
    bool Complete = true;
    for (int32 I = 1; I < Path.Num(); ++I)
    {
        const FVector A = Path[I-1];
        const FVector B = Path[I];
        const double Segment = FVector::Dist(A, B);
        const double Available = FMath::Max(0., Budget - Distance);
        const bool Cut = Segment > Available + 0.001;
        if (Cut) Path[I] = A + (B - A).GetSafeNormal() * Available;

        // The mount clearance can span several wave samples on a thick arm.
        const double Skip = Width + 1 - Distance;
        const FVector From = Skip > 0 ? A + (Path[I] - A).GetClampedToMaxSize(Skip) : A;
        FHitResult Hit;
        if (Target && bCheckObstacles && !From.Equals(Path[I]) &&
            GetWorld()->SweepSingleByChannel(Hit, From, Path[I], FQuat::Identity, ECC_Visibility,
                FCollisionShape::MakeSphere(Width), Query))
        {
            Path[I] = Hit.Location;
            Blocked = true;
        }
        Distance += FVector::Dist(A, Path[I]);
        if (Blocked || Cut)
        {
            Complete = false;
            Blocked |= Target && Budget >= MaxLength;
            Path.SetNum(I+1, EAllowShrinking::No);
            break;
        }
    }
    Length = Distance;
    if (!Target)
    {
        if (Length >= 0.01) return ETentaclePhase::Retracting;
        Length = 0;
        return ETentaclePhase::Hidden;
    }
    if (Blocked)
    {
        Approach = FVector::ZeroVector;
        return ETentaclePhase::Blocked;
    }
    if (AimMode != EAim::None)
    {
        if (!Complete) return ETentaclePhase::Pursuing;
        if (SnapTime >= 0)
        {
            if (SnapAction == ETentacleSnap::Grab)
                return SnapTime < 0.66 ? ETentaclePhase::Wrapping :
                    SnapTime < 1.88 ? ETentaclePhase::Holding : ETentaclePhase::Recovering;
            const bool Axe = IsBlade();
            if (SnapTime < (Axe ? 0.78 + 0.10 * FMath::Clamp(HeadWeight, 0.f, 1.f) : 0.57)) return ETentaclePhase::Windup;
            return SnapTime < (Axe ? 1.34 + 0.17 * FMath::Clamp(HeadWeight, 0.f, 1.f) : 1.12) ? ETentaclePhase::Striking : ETentaclePhase::Recovering;
        }
        if (AimMode == EAim::Track) return ETentaclePhase::Tracking;
        if (StrikeTime < 0) StrikeTime = 0;
        if (StrikeTime < 1) return ETentaclePhase::Windup;
        return StrikeTime < 1.5 ? ETentaclePhase::Striking : ETentaclePhase::Recovering;
    }
    if (bGuardingLane) return Complete ? ETentaclePhase::Guarding : ETentaclePhase::Pursuing;
    if (!bWrapTarget) return Complete ? ETentaclePhase::Reached : ETentaclePhase::Pursuing;
    if (Distance <= Wrist) return ETentaclePhase::Pursuing;
    return Complete ? ETentaclePhase::Holding : ETentaclePhase::Wrapping;
}

void UPursuitTentacleComponent::DrawArm()
{
    Surface->SetVisibility(Length >= 0.01f);
    if (!Surface->IsVisible() || Path.Num() < 2) return;
    if (Surface->GetMaterial(0) != Skin) Surface->SetMaterial(0, Skin);

    // Keep fine sampling at the moving grip even on a forty metre extension.
    constexpr int32 Rings = 193, Sides = 12, Stride = Sides + 1;
    // Length is a Blueprint float. Rounding up at the wrist used to steal
    // a ring from the body, shifting every vertex on alternating frames.
    const double Coil = FMath::Max(0.f, Length - float(Wrist));
    const int32 Split = Rings - 1 - FMath::Min(96, FMath::CeilToInt(Coil / 6));
    const double Lead = Length - Coil;
    FVector Centers[Rings];
    FArmPathCursor Cursor{Path};
    const FTransform Frame = GetComponentTransform();
    for (int32 I = 0; I < Rings; ++I)
    {
        double At = I <= Split ? Lead * I / Split : Lead + Coil * (I - Split) / (Rings - 1 - Split);
        if (AimMode != EAim::None && !TrackDistances.IsEmpty())
        {
            const double X = double(I) * (TrackDistances.Num() - 1) / (Rings - 1);
            const int32 J = FMath::Min(int32(X), TrackDistances.Num() - 2);
            At = Length * FMath::Lerp(TrackDistances[J], TrackDistances[J+1], X - J);
        }
        Centers[I] = Frame.InverseTransformPosition(Cursor.Sample(At));
    }

    TArray<FVector> Vertices, Normals;
    TArray<FProcMeshTangent> Tangents;
    TArray<FColor> Colors;
    TArray<FVector2D> UVs;
    Vertices.Reserve(Rings * Stride);
    Normals.Reserve(Rings * Stride);
    Tangents.Reserve(Rings * Stride);
    Colors.Reserve(Rings * Stride);
    UVs.Reserve(Rings * Stride);
    const double Morph = EdgeMorph();
    FVector Axis = FVector::UpVector, Right = FVector::RightVector;
    const double Time = GetWorld()->GetTimeSeconds();
    for (int32 I = 0; I < Rings; ++I)
    {
        const FVector Along = Centers[FMath::Min(Rings-1, I+1)] - Centers[FMath::Max(0, I-1)];
        const FVector Direction = Along.GetSafeNormal(UE_SMALL_NUMBER, Axis);
        Right = FQuat::FindBetweenNormals(Axis, Direction).RotateVector(Right);
        Axis = Direction;
        const FVector Up = FVector::CrossProduct(Axis, Right);
        const double U = double(I) / (Rings - 1);
        const double Wave = 0.5 + 0.5 * cos(38 * U - 5 * Time);
        const double Radius = FMath::Max(1.f, Thickness) * (1 - 0.46 * U) *
            (1 - FMath::SmoothStep(0.94, 1., U)) * (0.92 + 0.08 * Wave) * (AimMode != EAim::None ? AimGirth(U) : 1);
        for (int32 J = 0; J <= Sides; ++J)
        {
            const double V = double(J) / Sides;
            const double Angle = V * UE_TWO_PI + 4 * U;
            const FVector Normal = Right * cos(Angle) + Up * sin(Angle);
            const bool Ridge = J % 4 == 0;
            FVector Offset = Normal * Radius * (Ridge ? 1.08 : 1.);
            double Rim = 0;
            if (Morph > 0 && U > 0.75)
            {
                const double T = (U - 0.75) * 4;
                const FVector Down = FVector::VectorPlaneProject(-FVector::UpVector, Axis).GetSafeNormal();
                const double Face = (1 + FVector::DotProduct(Normal, Down)) * 0.5;
                if (IsBlade())
                {
                    const double Arc = FMath::Max(0., 1 - FMath::Square((T - 0.61) / 0.39));
                    const double Back = 14 * sin(UE_DOUBLE_PI * T) + 18 * exp(-FMath::Square((T - 0.56) / 0.09));
                    const bool Barbs = SnapAction == ETentacleSnap::Barbs;
                    const double Tooth = FMath::Max(0., 1 - FMath::Abs((I - 144) % 10 - 5) / 4.5);
                    const double Beard = Barbs ? (11 + pow(Tooth, 1.65) * (62 + 36 * sin(UE_DOUBLE_PI * T)))
                        * FMath::SmoothStep(0., 0.19, T) : 98 * pow(Arc, 0.3);
                    const double Sweep = Barbs ? Beard * 0.16 : Face * (T - 0.61)
                        * FMath::SmoothStep(0.22, 0.48, T) * (T < 0.61 ? 48 : 138);
                    Offset += Morph * (Down * (Beard * Face - Back * (1 - Face)) + Axis * Face * Sweep);
                    Rim = FMath::SmoothStep(0.90, 1., Face);
                }
                else
                {
                    const double Width = (8.4 + 13.6 * FMath::Clamp(SpikeFlare, 0.f, 1.f)) * (1 - pow(T, 1.6)) * (0.72 + 0.28 * FMath::Abs(cos(2 * Angle)));
                    Offset = FMath::Lerp(Offset, Normal * Width, Morph * FMath::SmoothStep(0., 0.19, T));
                    Rim = FMath::SmoothStep(0.84, 1., FMath::Abs(cos(2 * Angle)));
                }
            }
            Vertices.Add(Centers[I] + Offset);
            Normals.Add(Normal);
            Tangents.Emplace(Axis, false);
            UVs.Emplace(U, V);
            const FColor Pulse = bGuardingLane ? FColor(8, 65 + 125 * Wave, 170 + 85 * Wave, 220)
                : FColor(85 + 155 * Wave, 9 + 36 * Wave, 20, 220);
            const bool Accent = AimMode != EAim::None && bBulbousTip && (U > 0.965 || I == 163);
            FColor Tint = Accent ? FColor(255, 139, 53, 230) : Ridge ? Pulse : FColor(12, 3, 18, 0);
            if (Morph > 0 && U > 0.75)
            {
                const double Fade = Morph * FMath::SmoothStep(0.75, 0.80, U);
                Tint = FColor(FMath::Lerp(double(Tint.R), 122 + 133 * Rim, Fade),
                    FMath::Lerp(double(Tint.G), 9 + 130 * Rim, Fade),
                    FMath::Lerp(double(Tint.B), 26 + 27 * Rim, Fade),
                    FMath::Lerp(double(Tint.A), 35 + 195 * Rim, Fade));
            }
            Colors.Add(Tint);
        }
    }

    if (Morph > 0)
    {
        // The edge no longer has a circular cross section.
        for (int32 I = 3 * (Rings - 1) / 4; I < Rings; ++I)
            for (int32 J = 0; J <= Sides; ++J)
            {
                const int32 K = I * Stride + J;
                const FVector Along = Vertices[FMath::Min(I + 1, Rings - 1) * Stride + J] - Vertices[K - Stride];
                const FVector Around = Vertices[I * Stride + (J+1)%Sides] - Vertices[I * Stride + (J+Sides-1)%Sides];
                Normals[K] = FVector::CrossProduct(Around, Along).GetSafeNormal(UE_SMALL_NUMBER, Normals[K]);
                Tangents[K] = FProcMeshTangent(Along.GetSafeNormal(), false);
            }
    }

    if (Surface->GetNumSections() == 0)
    {
        TArray<int32> Triangles;
        for (int32 I = 0; I < Rings-1; ++I)
            for (int32 J = 0; J < Sides; ++J)
            {
                const int32 A = I * Stride + J;
                const int32 B = A + Stride;
                Triangles.Append({ A, B, A+1, A+1, B, B+1 });
            }
        Surface->CreateMeshSection(0, Vertices, Triangles, Normals, UVs, Colors, Tangents, false);
    }
    else
        Surface->UpdateMeshSection(0, Vertices, Normals, UVs, Colors, Tangents);
}
