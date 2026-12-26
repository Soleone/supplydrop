#pragma once

#include "CoreMinimal.h"
#include "Components/ActorComponent.h"
#include "TentacleCoordinatorComponent.generated.h"

class UPursuitTentacleComponent;

/** Assigns a group of arms to one victim. Add one coordinator per independent group. */
UCLASS(ClassGroup=(Supplydrop), meta=(BlueprintSpawnableComponent))
class SUPPLYDROPTENTACLES_API UTentacleCoordinatorComponent : public UActorComponent
{
    GENERATED_BODY()

public:
    UTentacleCoordinatorComponent();

    UFUNCTION(BlueprintCallable, Category="Tentacles")
    void Hunt(AActor* Actor);

    UFUNCTION(BlueprintCallable, Category="Tentacles")
    void HuntPlayer(int32 PlayerIndex = 0);

    UFUNCTION(BlueprintCallable, Category="Tentacles")
    void Disengage();

    /** Reconsider all assignments next tick, including newly added arms and exits. */
    UFUNCTION(BlueprintCallable, Category="Tentacles")
    void Replan();

    UPROPERTY(BlueprintReadOnly, Category="Tentacles")
    TObjectPtr<AActor> Target;

    /** Also control tentacles on these actors, for traps distributed around a room. */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Tentacles|Team")
    TArray<TObjectPtr<AActor>> AdditionalHosts;

    /** Only recruit arms with this component tag. None recruits every arm on each host. */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Tentacles|Team")
    FName ArmTag;

    /** Zero creates a purely defensive formation. */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Tentacles|Team", meta=(ClampMin="0"))
    int32 Hunters = 1;

    /** Optional exits. Place each marker at blocking height, with local Y spanning the opening. */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Tentacles|Lanes")
    TArray<TObjectPtr<AActor>> Exits;

    /** Minimum distance ahead of the target when no exits are specified. */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Tentacles|Lanes", meta=(ClampMin="1", Units="cm"))
    float StandOff = 350;

    /** Increase standoff for a running target, up to twice the base distance. */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Tentacles|Lanes", meta=(ClampMin="0", Units="s"))
    float Prediction = 0.65f;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Tentacles|Lanes", meta=(ClampMin="1", Units="cm"))
    float LaneWidth = 300;

    /** Delay between decisions. Arms finish deploying before accepting a new lane. */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Tentacles|Lanes", meta=(ClampMin="0.1", Units="s"))
    float DecisionInterval = 1.25f;

    /** Enable Pawn blocking on the straight part of each fully deployed guard. */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Tentacles|Lanes")
    bool bBlockPawns = false;

protected:
    virtual void TickComponent(float DeltaTime, ELevelTick TickType, FActorComponentTickFunction* Tick) override;
    virtual void EndPlay(const EEndPlayReason::Type Reason) override;

private:
    struct FOrder
    {
        TWeakObjectPtr<UPursuitTentacleComponent> Arm;
        bool bGuard = false;
        FVector Start = FVector::ZeroVector;
        FVector End = FVector::ZeroVector;
    };

    TArray<FOrder> Orders;
    int32 Player = INDEX_NONE;
    double Remaining = 0;
    FVector Heading = FVector::ZeroVector;
    FVector Previous = FVector::ZeroVector;
    bool bReplan = true;

    void Assign(double Speed);
    void ReleaseArms();
};
