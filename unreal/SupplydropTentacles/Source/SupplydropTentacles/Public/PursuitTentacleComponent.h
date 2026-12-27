#pragma once

#include "CoreMinimal.h"
#include "Components/SceneComponent.h"
#include "PursuitTentacleComponent.generated.h"

UENUM(BlueprintType)
enum class ETentaclePhase : uint8
{
    Hidden, Pursuing, Blocked, Wrapping, Holding, Retracting, Guarding, Reached, Windup, Striking, Recovering, Tracking
};

UENUM(BlueprintType)
enum class ETentacleSnap : uint8 { Grab, Spike, Axe, Barbs };

DECLARE_DYNAMIC_MULTICAST_DELEGATE_TwoParams(FTentaclePhaseChanged, ETentaclePhase, Phase, AActor*, Target);

/** Place at the point of emergence. Local +Z points out of the host. All distances are world centimetres. */
UCLASS(ClassGroup=(Supplydrop), meta=(BlueprintSpawnableComponent))
class SUPPLYDROPTENTACLES_API UPursuitTentacleComponent : public USceneComponent
{
    GENERATED_BODY()

public:
    UPursuitTentacleComponent();

    /** Track this actor until released or destroyed. Passing None retracts. */
    UFUNCTION(BlueprintCallable, Category="Tentacle")
    void Pursue(AActor* Actor);

    /** Face a moving target with a tapered tip. The body follows without making contact. */
    UFUNCTION(BlueprintCallable, Category="Tentacle")
    void Track(AActor* Actor);

    /** Trigger a single attack on the currently tracked actor. Returns false unless ready. */
    UFUNCTION(BlueprintCallable, Category="Tentacle")
    bool Snap(ETentacleSnap Action);

    /** Emerge, draw back, strike the near surface once and withdraw. Use on a standalone arm. */
    UFUNCTION(BlueprintCallable, Category="Tentacle")
    void Strike(AActor* Actor);

    /** Optional enlarged end for Track and Strike. Independent of weight. */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Tentacle|Aim")
    bool bBulbousTip = false;

    /** How far Track probes and hesitates when the target slows down. Zero keeps a steady watch. */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Tentacle|Aim", meta=(ClampMin="0", ClampMax="1"))
    float Curiosity = 1;

    /** Stagger separate arms without changing attack speed. */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Tentacle|Aim", meta=(ClampMin="0.25", ClampMax="2"))
    float InspectionRate = 1;

    /** Weight of the leading end. Controls lag, delayed release and rebound. */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Tentacle|Aim", DisplayName="Tip Weight", meta=(ClampMin="0", ClampMax="1"))
    float HeadWeight = 0.75f;

    /** Wind this many times during a snap grab. Independent of the pursuit grip. */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Tentacle|Snap", meta=(ClampMin="1", ClampMax="3"))
    int32 SnapTurns = 2;

    /** From needle to broad lance. */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Tentacle|Snap", meta=(ClampMin="0", ClampMax="1"))
    float SpikeFlare = 0;

    /** Let sibling Track components on this actor steer around each other. */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Tentacle|Snap")
    bool bAvoidSiblingArms = true;

    /** Wait for this local player and follow their current pawn through respawns. */
    UFUNCTION(BlueprintCallable, Category="Tentacle")
    void FollowPlayer(int32 PlayerIndex = 0);

    /** Stop tracking and draw the tip back along its current path. */
    UFUNCTION(BlueprintCallable, Category="Tentacle")
    void Retract();

    /** Cover a fixed line across an escape route. The actor is watched for destruction. */
    UFUNCTION(BlueprintCallable, Category="Tentacle")
    void GuardLane(AActor* Actor, FVector Start, FVector End, bool bBlockPawns = false);

    /** True only while a deployed lane has live Pawn collision. */
    UFUNCTION(BlueprintPure, Category="Tentacle")
    bool IsLaneSolid() const;

    UPROPERTY(BlueprintReadOnly, Category="Tentacle")
    bool bGuardingLane = false;

    UPROPERTY(BlueprintReadOnly, Category="Tentacle")
    FVector LaneStart = FVector::ZeroVector;

    UPROPERTY(BlueprintReadOnly, Category="Tentacle")
    FVector LaneEnd = FVector::ZeroVector;

    /** Optional ordered waypoints in the room. Move them to steer the arm during play. */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Tentacle|Route")
    TArray<TObjectPtr<AActor>> Guides;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Tentacle|Route", meta=(ClampMin="1", Units="cm/s"))
    float Speed = 800;

    /** Total budget including bends and the grip. */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Tentacle|Route", meta=(ClampMin="1", Units="cm"))
    float MaxLength = 4000;

    /** Remember the moving target's path while chasing it. Zero aims straight from the last guide. */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Tentacle|Route", meta=(ClampMin="0", Units="cm"))
    float TrailLength = 1200;

    /** Preferred radius of a turn. Short adjacent spans limit the available space. */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Tentacle|Route", meta=(ClampMin="1", Units="cm"))
    float BendRadius = 180;

    /** Launch and recall ease, body sag and follow-through. Zero tracks the route directly. */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Tentacle|Route", meta=(ClampMin="0", ClampMax="1"))
    float MotionWeight = 0.7f;

    /** Travelling wave amplitude. Independent of Motion Weight. */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Tentacle|Route", meta=(ClampMin="0", Units="cm"))
    float WaveHeight = 12;

    /** Horizontal motion relative to Wave Height. Zero keeps the wave vertical. */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Tentacle|Route", meta=(ClampMin="0", ClampMax="1"))
    float WaveSpread = 0.8f;

    /** Offset the motion of arms sharing a socket or moving together. */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Tentacle|Route", meta=(Units="deg"))
    float WavePhase = 0;

    /** Stop at geometry blocking Visibility. The host and target are ignored. */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Tentacle|Route")
    bool bCheckObstacles = true;

    /** Turn off to reach the target point in 3D without winding around it. */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Tentacle|Grip")
    bool bWrapTarget = true;

    /** Zero uses the target's sphere or capsule, or 40 cm for other actors. */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Tentacle|Grip", meta=(ClampMin="0", Units="cm"))
    float GripRadius = 0;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Tentacle|Grip", meta=(ClampMin="0.5", ClampMax="3"))
    float Turns = 1.25f;

    /** Adjust the grip centre relative to the target's origin, in world space. */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Tentacle|Grip", meta=(Units="cm"))
    FVector TargetOffset = FVector::ZeroVector;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Tentacle|Skin", meta=(ClampMin="1", Units="cm"))
    float Thickness = 12;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Tentacle|Skin")
    TObjectPtr<UMaterialInterface> Skin;

    UPROPERTY(BlueprintAssignable, Category="Tentacle")
    FTentaclePhaseChanged OnPhaseChanged;

    UPROPERTY(BlueprintReadOnly, Category="Tentacle")
    ETentaclePhase Phase = ETentaclePhase::Hidden;

    UPROPERTY(BlueprintReadOnly, Category="Tentacle")
    TObjectPtr<AActor> Target;

    UPROPERTY(BlueprintReadOnly, Category="Tentacle")
    float Length = 0;

    UFUNCTION(BlueprintPure, Category="Tentacle")
    FVector GetTipLocation() const;

protected:
    virtual void BeginPlay() override;
    virtual void EndPlay(const EEndPlayReason::Type Reason) override;
    virtual void TickComponent(float DeltaTime, ELevelTick TickType, FActorComponentTickFunction* ThisTickFunction) override;

private:
    UPROPERTY(Transient)
    TObjectPtr<class UProceduralMeshComponent> Surface;

    UPROPERTY(Transient)
    TObjectPtr<class UBoxComponent> Barrier;

    bool bSolidRequested = false;
    void ClearLane();
    void UpdateBarrier(bool bDeployed);

    int32 Player = INDEX_NONE;
    TArray<FVector> Trail;
    TArray<FVector> Path;
    FVector Approach = FVector::ZeroVector;
    double Wrist = 0;

    struct FBodySpring
    {
        FVector Goal, Position, Velocity;
        FVector Follow(FVector Next, float Frequency, float DeltaTime, double Limit);
    };
    TArray<FBodySpring> Springs;
    double RampTime = 0;

    enum class EAim { None, Track, Strike };
    EAim AimMode = EAim::None;
    void StartAim(AActor* Actor, EAim Mode);
    bool bStrikeFromTrack = false;
    double StrikeTime = 0;
    FBodySpring AimSpring, ArchSpring;
    double StillTime = 0;
    FVector LookGoal = FVector::ZeroVector;
    FVector Look = FVector::ZeroVector;
    TArray<double> TrackDistances;
    FVector AimSide = FVector::ZeroVector;
    void ShapeAim(FVector Center, FVector Contact, float DeltaTime);
    ETentacleSnap SnapAction = ETentacleSnap::Grab;
    double SnapTime = -1;
    FVector GripHeading = FVector::ZeroVector;
    void AvoidSiblings();
    bool IsBlade() const { return SnapAction == ETentacleSnap::Axe || SnapAction == ETentacleSnap::Barbs; }
    double EdgeMorph() const;
    void ShapeSnap(FVector Center, double Radius, bool bSphere);
    double AimGirth(double U) const;

    void SetTarget(AActor* Actor);
    void ShapeApproach(TArray<FVector>& Knots, float DeltaTime);
    void DeformBody(double Total, float DeltaTime, double Tracking = 0);
    double BuildRoute(double Step, double Width, float DeltaTime);
    ETentaclePhase Advance(float DeltaTime);
    void DrawArm();
};
