package com.studyos.integration;

import com.studyos.planner.StudyPlanService;
import com.studyos.workspaces.LearningObjective;
import com.studyos.workspaces.WorkspaceType;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.LocalDate;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/integrations/goalify")
public class GoalifyIntegrationController {
    private final GoalifyIntegrationService goalify;
    private final String bridgeSecret;

    public GoalifyIntegrationController(
            GoalifyIntegrationService goalify,
            @Value("${studyos.bridge.secret:${STUDYOS_BRIDGE_SECRET:}}") String bridgeSecret) {
        this.goalify = goalify;
        this.bridgeSecret = bridgeSecret == null ? "" : bridgeSecret.trim();
    }

    /**
     * Constant-time shared-secret guard for service-to-service bridge calls
     * when STUDYOS_BRIDGE_SECRET is configured.
     */
    private void verifyBridgeSecret(String provided) {
        if (bridgeSecret.isEmpty()) {
            return;
        }
        if (provided == null || !MessageDigest.isEqual(
                bridgeSecret.getBytes(StandardCharsets.UTF_8),
                provided.trim().getBytes(StandardCharsets.UTF_8))) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Invalid OneUp bridge credentials");
        }
    }

    /**
     * Accept either canonical UUID strings or OneUp Prisma CUID strings and map
     * non-UUID identifiers deterministically to a stable UUID so cross-service
     * calls never fail deserialization.
     */
    static UUID parseExternalId(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        String trimmed = raw.trim();
        try {
            return UUID.fromString(trimmed);
        } catch (IllegalArgumentException ignored) {
            return UUID.nameUUIDFromBytes(("oneup:" + trimmed).getBytes(StandardCharsets.UTF_8));
        }
    }

    @PostMapping("/detect-learning-goal")
    public LearningGoalDetector.Result detect(
            @RequestHeader(value = "X-OneUp-Bridge-Secret", required = false) String secret,
            @RequestBody GoalText request) {
        verifyBridgeSecret(secret);
        return LearningGoalDetector.detect(request.title(), request.description());
    }

    @PostMapping("/activate")
    public GoalifyIntegrationService.Activation activate(
            @RequestHeader(value = "X-OneUp-Bridge-Secret", required = false) String secret,
            @Valid @RequestBody ActivationRequest request) {
        verifyBridgeSecret(secret);
        return goalify.activate(new GoalifyIntegrationService.ActivationCommand(
                parseExternalId(request.userId()),
                parseExternalId(request.goalifyGoalId()),
                request.title(),
                request.description(),
                request.enabled() == null || request.enabled(),
                request.workspaceType(),
                request.objective(),
                request.targetDate(),
                request.examDate()));
    }

    @GetMapping("/workspaces/{workspaceId}/recommendations")
    public GoalifyIntegrationService.RecommendationEnvelope recommendations(
            @RequestHeader(value = "X-OneUp-Bridge-Secret", required = false) String secret,
            @PathVariable UUID workspaceId,
            @RequestParam(defaultValue = "120") @Min(10) @Max(480) int availableMinutes,
            @RequestParam(required = false) LocalDate date) {
        verifyBridgeSecret(secret);
        return goalify.recommendations(workspaceId, availableMinutes, date == null ? LocalDate.now() : date);
    }

    @PostMapping("/workspaces/{workspaceId}/task-links")
    public GoalifyIntegrationService.TaskLink link(
            @RequestHeader(value = "X-OneUp-Bridge-Secret", required = false) String secret,
            @PathVariable UUID workspaceId,
            @Valid @RequestBody LinkRequest request) {
        verifyBridgeSecret(secret);
        return goalify.link(
                workspaceId,
                request.studyTaskId(),
                parseExternalId(request.goalifyGoalId()),
                parseExternalId(request.goalifyTaskId()));
    }

    @PostMapping("/workspaces/{workspaceId}/task-completions/{studyTaskId}")
    public StudyPlanService.Completion complete(
            @RequestHeader(value = "X-OneUp-Bridge-Secret", required = false) String secret,
            @PathVariable UUID workspaceId,
            @PathVariable UUID studyTaskId,
            @RequestBody(required = false) CompletionRequest request) {
        verifyBridgeSecret(secret);
        CompletionRequest value = request == null ? new CompletionRequest(null, true, null) : request;
        return goalify.completion(
                workspaceId,
                studyTaskId,
                value.actualMinutes(),
                value.completed() == null || value.completed(),
                value.feedback());
    }

    @GetMapping("/workspaces/{workspaceId}/social-progress")
    public GoalifyIntegrationService.SocialProgress social(
            @RequestHeader(value = "X-OneUp-Bridge-Secret", required = false) String secret,
            @PathVariable UUID workspaceId) {
        verifyBridgeSecret(secret);
        return goalify.socialProgress(workspaceId);
    }

    @PostMapping("/copilot/route")
    public CopilotContextRouter.Route route(
            @RequestHeader(value = "X-OneUp-Bridge-Secret", required = false) String secret,
            @RequestBody CopilotRequest request) {
        verifyBridgeSecret(secret);
        return CopilotContextRouter.route(request.workspaceId(), request.goalType());
    }

    public record GoalText(String title, String description) {}

    public record ActivationRequest(
            String userId,
            @NotBlank String goalifyGoalId,
            @NotBlank String title,
            String description,
            Boolean enabled,
            WorkspaceType workspaceType,
            LearningObjective objective,
            LocalDate targetDate,
            LocalDate examDate) {}

    public record LinkRequest(UUID studyTaskId, String goalifyGoalId, String goalifyTaskId) {}

    public record CompletionRequest(Integer actualMinutes, Boolean completed, String feedback) {}

    public record CopilotRequest(UUID workspaceId, String goalType) {}
}
