-- CreateEnum
CREATE TYPE "Role" AS ENUM ('SUPER_ADMIN', 'REGIONAL_SERVICE_MANAGER', 'REGIONAL_VIEWER', 'DEALER_PRINCIPAL', 'DEALER_SERVICE_MANAGER', 'SERVICE_ADVISOR', 'WORKSHOP_SUPERVISOR', 'TECHNICIAN', 'PARTS_OFFICER', 'WARRANTY_OFFICER');

-- CreateEnum
CREATE TYPE "DealerStatus" AS ENUM ('ACTIVE', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "CustomerType" AS ENUM ('INDIVIDUAL', 'FLEET', 'CORPORATE', 'GOVERNMENT');

-- CreateEnum
CREATE TYPE "Powertrain" AS ENUM ('ICE', 'EV', 'HYBRID', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "ModelSourceType" AS ENUM ('OFFICIAL', 'REGIONAL_APPROVED', 'CUSTOM');

-- CreateEnum
CREATE TYPE "CatalogStatus" AS ENUM ('ACTIVE', 'INACTIVE', 'PENDING_REVIEW');

-- CreateEnum
CREATE TYPE "CustomModelStatus" AS ENUM ('PENDING_MODEL_REVIEW', 'INFO_REQUESTED', 'APPROVED', 'MAPPED', 'REJECTED');

-- CreateEnum
CREATE TYPE "Priority" AS ENUM ('LOW', 'NORMAL', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "JobStatus" AS ENUM ('DRAFT', 'VEHICLE_RECEIVED', 'WAITING_DIAGNOSIS', 'UNDER_DIAGNOSIS', 'WAITING_CUSTOMER_APPROVAL', 'WAITING_PARTS', 'PARTS_RECEIVED', 'UNDER_REPAIR', 'REPAIR_COMPLETED', 'QUALITY_CONTROL', 'ROAD_TEST', 'WAITING_DELIVERY', 'DELIVERED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "RepairTaskType" AS ENUM ('PART_REPLACEMENT', 'MECHANICAL_REPAIR', 'ELECTRICAL_REPAIR', 'ADJUSTMENT', 'SOFTWARE_UPDATE', 'PROGRAMMING', 'CALIBRATION', 'INSPECTION', 'OTHER');

-- CreateEnum
CREATE TYPE "TaskStatus" AS ENUM ('PENDING', 'IN_PROGRESS', 'DONE', 'CANCELLED');

-- CreateEnum
CREATE TYPE "EscalationStatus" AS ENUM ('NONE', 'DEALER_ESCALATED', 'REGIONAL_ESCALATED', 'MANAGEMENT');

-- CreateEnum
CREATE TYPE "PartsOrderStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'CONFIRMED', 'PROCESSING', 'SHIPPED', 'PARTIALLY_RECEIVED', 'FULLY_RECEIVED', 'BACKORDERED', 'DELAYED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "WarrantyStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'PENDING', 'APPROVED', 'REJECTED', 'INFO_REQUIRED', 'CLOSED');

-- CreateEnum
CREATE TYPE "FactorySupportStatus" AS ENUM ('NOT_REQUIRED', 'REQUESTED', 'IN_PROGRESS', 'RESOLVED');

-- CreateEnum
CREATE TYPE "FollowUpStatus" AS ENUM ('PENDING', 'DONE', 'NO_ANSWER', 'CANCELLED');

-- CreateEnum
CREATE TYPE "RepeatStatus" AS ENUM ('CANDIDATE', 'CONFIRMED', 'DISMISSED');

-- CreateEnum
CREATE TYPE "AlertPriority" AS ENUM ('INFO', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "AlertResolution" AS ENUM ('OPEN', 'RESOLVED', 'CLOSED');

-- CreateEnum
CREATE TYPE "ActionStatus" AS ENUM ('OPEN', 'ACKNOWLEDGED', 'IN_PROGRESS', 'WAITING', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ReportStatus" AS ENUM ('PENDING', 'READY', 'FAILED');

-- CreateEnum
CREATE TYPE "ReportFormat" AS ENUM ('PDF', 'XLSX', 'CSV');

-- CreateTable
CREATE TABLE "dealers" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameEn" TEXT,
    "pinHash" TEXT NOT NULL,
    "pinFailedCount" INTEGER NOT NULL DEFAULT 0,
    "pinLockedUntil" TIMESTAMP(3),
    "themeColor" TEXT NOT NULL DEFAULT '#1d5fd1',
    "logoPath" TEXT,
    "address" TEXT,
    "province" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "status" "DealerStatus" NOT NULL DEFAULT 'ACTIVE',
    "regionalManagerId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dealers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_centers" (
    "id" TEXT NOT NULL,
    "dealerId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT,
    "phone" TEXT,
    "contactName" TEXT,
    "operatingHours" TEXT,
    "bayCapacity" INTEGER,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "service_centers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "role" "Role" NOT NULL,
    "dealerId" TEXT,
    "serviceCenterId" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "language" TEXT NOT NULL DEFAULT 'th',
    "theme" TEXT NOT NULL DEFAULT 'light',
    "skills" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "dailyCapacityHours" DOUBLE PRECISION,
    "failedLogins" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMP(3),
    "lastLoginAt" TIMESTAMP(3),
    "mustChangePassword" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "regional_assignments" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "dealerId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "regional_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "role_permissions" (
    "role" "Role" NOT NULL,
    "permission" TEXT NOT NULL,

    CONSTRAINT "role_permissions_pkey" PRIMARY KEY ("role","permission")
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "csrfToken" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "activeDealerId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "ip" TEXT,
    "userAgent" TEXT,

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "login_attempts" (
    "id" BIGSERIAL NOT NULL,
    "key" TEXT NOT NULL,
    "ip" TEXT,
    "success" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "login_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customers" (
    "id" TEXT NOT NULL,
    "dealerId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "CustomerType" NOT NULL DEFAULT 'INDIVIDUAL',
    "taxId" TEXT,
    "contactPerson" TEXT,
    "fleetManager" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "address" TEXT,
    "fleetSize" INTEGER,
    "importance" TEXT NOT NULL DEFAULT 'STANDARD',
    "preferredContact" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "customers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "internal_vehicle_categories" (
    "code" TEXT NOT NULL,
    "nameTh" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "internal_vehicle_categories_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "official_vehicle_model_master" (
    "id" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "officialName" TEXT NOT NULL,
    "normalizedName" TEXT NOT NULL,
    "sourceType" "ModelSourceType" NOT NULL DEFAULT 'OFFICIAL',
    "productCategory" TEXT,
    "vehicleType" TEXT,
    "engineType" TEXT,
    "fuelType" TEXT,
    "powertrain" "Powertrain" NOT NULL DEFAULT 'UNKNOWN',
    "specs" JSONB,
    "productUrl" TEXT,
    "imageUrl" TEXT,
    "brochureUrl" TEXT,
    "sourceWebsite" TEXT,
    "lastVerifiedAt" TIMESTAMP(3),
    "status" "CatalogStatus" NOT NULL DEFAULT 'ACTIVE',
    "catalogVersion" INTEGER NOT NULL DEFAULT 1,
    "internalCategoryCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "official_vehicle_model_master_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "model_aliases" (
    "id" TEXT NOT NULL,
    "alias" TEXT NOT NULL,
    "original" TEXT NOT NULL,
    "modelId" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "model_aliases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalog_sync_runs" (
    "id" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "status" TEXT NOT NULL,
    "sourceUrl" TEXT NOT NULL,
    "pagesFetched" INTEGER NOT NULL DEFAULT 0,
    "diff" JSONB,
    "error" TEXT,
    "startedById" TEXT,
    "appliedById" TEXT,
    "appliedAt" TIMESTAMP(3),

    CONSTRAINT "catalog_sync_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "custom_model_requests" (
    "id" TEXT NOT NULL,
    "dealerId" TEXT NOT NULL,
    "submittedName" TEXT NOT NULL,
    "vehicleType" TEXT,
    "fuelType" TEXT,
    "engineType" TEXT,
    "description" TEXT,
    "reason" TEXT,
    "status" "CustomModelStatus" NOT NULL DEFAULT 'PENDING_MODEL_REVIEW',
    "mappedModelId" TEXT,
    "reviewNote" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "submittedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "custom_model_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicles" (
    "id" TEXT NOT NULL,
    "dealerId" TEXT NOT NULL,
    "vin" TEXT NOT NULL,
    "registration" TEXT,
    "modelId" TEXT,
    "modelSourceType" "ModelSourceType" NOT NULL DEFAULT 'OFFICIAL',
    "modelNameSnapshot" TEXT NOT NULL,
    "customModelRequestId" TEXT,
    "modelCatalogVersion" INTEGER,
    "modelVerificationStatus" TEXT NOT NULL DEFAULT 'VERIFIED',
    "vehicleType" TEXT,
    "engineNumber" TEXT,
    "motorNumber" TEXT,
    "batteryInfo" TEXT,
    "fleetNumber" TEXT,
    "color" TEXT,
    "fuelType" TEXT,
    "powertrain" "Powertrain" NOT NULL DEFAULT 'UNKNOWN',
    "customerId" TEXT,
    "warrantyStart" TIMESTAMP(3),
    "warrantyEnd" TIMESTAMP(3),
    "odometer" INTEGER,
    "lastServiceDate" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "location" TEXT,
    "attributes" JSONB,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "vehicles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job_counters" (
    "dealerId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "seq" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "job_counters_pkey" PRIMARY KEY ("dealerId","day")
);

-- CreateTable
CREATE TABLE "service_jobs" (
    "id" TEXT NOT NULL,
    "dealerId" TEXT NOT NULL,
    "serviceCenterId" TEXT,
    "jobNo" TEXT NOT NULL,
    "vehicleId" TEXT NOT NULL,
    "customerId" TEXT,
    "advisorId" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL,
    "priority" "Priority" NOT NULL DEFAULT 'NORMAL',
    "vehicleDown" BOOLEAN NOT NULL DEFAULT false,
    "drivableStatus" TEXT,
    "complaint" TEXT NOT NULL,
    "complaintCategory" TEXT,
    "frequency" TEXT,
    "operatingConditions" TEXT,
    "warningLights" TEXT,
    "customerRequest" TEXT,
    "odometer" INTEGER,
    "expectedDeliveryAt" TIMESTAMP(3),
    "status" "JobStatus" NOT NULL DEFAULT 'VEHICLE_RECEIVED',
    "statusChangedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastProgressAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "repairCompletedAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "closeReason" TEXT,
    "factorySupportStatus" "FactorySupportStatus" NOT NULL DEFAULT 'NOT_REQUIRED',
    "factorySupportRef" TEXT,
    "modelIdSnapshot" TEXT,
    "modelNameSnapshot" TEXT,
    "modelSourceSnapshot" "ModelSourceType",
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "service_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job_transfers" (
    "id" TEXT NOT NULL,
    "dealerId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "fromCenterId" TEXT,
    "toCenterId" TEXT NOT NULL,
    "reason" TEXT,
    "transferredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "transferredById" TEXT,

    CONSTRAINT "job_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reception_inspections" (
    "id" TEXT NOT NULL,
    "dealerId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "exteriorCondition" TEXT,
    "existingDamage" TEXT,
    "fuelLevel" TEXT,
    "socPercent" INTEGER,
    "odometer" INTEGER,
    "accessories" JSONB,
    "notes" TEXT,
    "customerSignature" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reception_inspections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job_status_history" (
    "id" TEXT NOT NULL,
    "dealerId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "fromStatus" "JobStatus",
    "toStatus" "JobStatus" NOT NULL,
    "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "changedById" TEXT,
    "remarks" TEXT,

    CONSTRAINT "job_status_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "diagnoses" (
    "id" TEXT NOT NULL,
    "dealerId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "technicianId" TEXT,
    "diagnosedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dtc" TEXT,
    "procedure" TEXT,
    "findings" TEXT,
    "rootCause" TEXT,
    "measurements" TEXT,
    "result" TEXT,
    "failedComponent" TEXT,
    "notes" TEXT,
    "recommendedRepair" TEXT,
    "factorySupportRequired" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "diagnoses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "repair_tasks" (
    "id" TEXT NOT NULL,
    "dealerId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "type" "RepairTaskType" NOT NULL,
    "description" TEXT NOT NULL,
    "technicianId" TEXT,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "status" "TaskStatus" NOT NULL DEFAULT 'PENDING',
    "remarks" TEXT,
    "partsUsed" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "repair_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "delay_categories" (
    "code" TEXT NOT NULL,
    "nameTh" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "delay_categories_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "job_delays" (
    "id" TEXT NOT NULL,
    "dealerId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "categoryCode" TEXT NOT NULL,
    "details" TEXT NOT NULL,
    "responsibleName" TEXT NOT NULL,
    "responsibleUserId" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "nextAction" TEXT NOT NULL,
    "nextActionDueAt" TIMESTAMP(3),
    "expectedResolutionAt" TIMESTAMP(3),
    "customerImpact" TEXT,
    "escalation" "EscalationStatus" NOT NULL DEFAULT 'NONE',
    "resolvedAt" TIMESTAMP(3),
    "resolutionNote" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "job_delays_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "foton_ro_references" (
    "id" TEXT NOT NULL,
    "dealerId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "vehicleId" TEXT NOT NULL,
    "roNumber" TEXT NOT NULL,
    "submittedAt" TIMESTAMP(3) NOT NULL,
    "confirmedAt" TIMESTAMP(3),
    "shippedAt" TIMESTAMP(3),
    "expectedArrivalAt" TIMESTAMP(3),
    "status" "PartsOrderStatus" NOT NULL DEFAULT 'SUBMITTED',
    "statusUpdatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "remarks" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "foton_ro_references_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "parts_order_lines" (
    "id" TEXT NOT NULL,
    "dealerId" TEXT NOT NULL,
    "roId" TEXT NOT NULL,
    "partNumber" TEXT NOT NULL,
    "description" TEXT,
    "qtyOrdered" INTEGER NOT NULL,
    "remarks" TEXT,
    "incorrectPart" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "parts_order_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "parts_deliveries" (
    "id" TEXT NOT NULL,
    "dealerId" TEXT NOT NULL,
    "lineId" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL,
    "qty" INTEGER NOT NULL,
    "notes" TEXT,
    "receivedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "parts_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dealer_purchase_orders" (
    "id" TEXT NOT NULL,
    "dealerId" TEXT NOT NULL,
    "poNumber" TEXT NOT NULL,
    "poDate" TIMESTAMP(3) NOT NULL,
    "supplier" TEXT NOT NULL,
    "supplierContact" TEXT,
    "roId" TEXT,
    "jobId" TEXT,
    "partNumber" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "expectedArrivalAt" TIMESTAMP(3),
    "actualArrivalAt" TIMESTAMP(3),
    "cost" DECIMAL(14,2),
    "status" "PartsOrderStatus" NOT NULL DEFAULT 'SUBMITTED',
    "remarks" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dealer_purchase_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "warranty_claims" (
    "id" TEXT NOT NULL,
    "dealerId" TEXT NOT NULL,
    "claimNo" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "vehicleId" TEXT NOT NULL,
    "claimDate" TIMESTAMP(3) NOT NULL,
    "failureDate" TIMESTAMP(3),
    "odometer" INTEGER,
    "partNumber" TEXT,
    "failedComponent" TEXT,
    "failureDescription" TEXT NOT NULL,
    "rootCause" TEXT,
    "repairDetails" TEXT,
    "submittedAt" TIMESTAMP(3),
    "status" "WarrantyStatus" NOT NULL DEFAULT 'DRAFT',
    "statusUpdatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approvedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "amount" DECIMAL(14,2),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "warranty_claims_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "qc_checklist_templates" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "modelId" TEXT,
    "items" JSONB NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "qc_checklist_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quality_checks" (
    "id" TEXT NOT NULL,
    "dealerId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "templateId" TEXT,
    "results" JSONB NOT NULL,
    "passed" BOOLEAN NOT NULL,
    "inspectorId" TEXT,
    "completedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "overrideReason" TEXT,
    "overrideById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quality_checks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "road_tests" (
    "id" TEXT NOT NULL,
    "dealerId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "required" BOOLEAN NOT NULL DEFAULT true,
    "testedAt" TIMESTAMP(3),
    "driverName" TEXT,
    "distanceKm" DOUBLE PRECISION,
    "result" TEXT,
    "findings" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "road_tests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicle_deliveries" (
    "id" TEXT NOT NULL,
    "dealerId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "deliveredAt" TIMESTAMP(3) NOT NULL,
    "odometer" INTEGER,
    "customerRep" TEXT NOT NULL,
    "checklist" JSONB,
    "repairSummary" TEXT NOT NULL,
    "customerConfirmed" BOOLEAN NOT NULL DEFAULT false,
    "signature" TEXT,
    "remarks" TEXT,
    "qcOverride" BOOLEAN NOT NULL DEFAULT false,
    "qcOverrideReason" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vehicle_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_follow_ups" (
    "id" TEXT NOT NULL,
    "dealerId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "dayOffset" INTEGER NOT NULL,
    "scheduledDate" DATE NOT NULL,
    "assignedToId" TEXT,
    "status" "FollowUpStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "contactedAt" TIMESTAMP(3),
    "contactResult" TEXT,
    "satisfaction" INTEGER,
    "problemResolved" BOOLEAN,
    "complaintExists" BOOLEAN,
    "furtherAction" TEXT,
    "nextFollowUpDate" DATE,
    "escalationCandidate" BOOLEAN NOT NULL DEFAULT false,
    "completedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_follow_ups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "repeat_repair_candidates" (
    "id" TEXT NOT NULL,
    "dealerId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "previousJobId" TEXT NOT NULL,
    "reasons" JSONB NOT NULL,
    "score" DOUBLE PRECISION NOT NULL,
    "status" "RepeatStatus" NOT NULL DEFAULT 'CANDIDATE',
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "repeat_repair_candidates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "alerts" (
    "id" TEXT NOT NULL,
    "dealerId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "priority" "AlertPriority" NOT NULL,
    "level" INTEGER NOT NULL DEFAULT 0,
    "jobId" TEXT,
    "vehicleId" TEXT,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "evidence" JSONB,
    "recommendedAction" TEXT NOT NULL,
    "assignedToId" TEXT,
    "triggeredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastEvaluatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acknowledgedAt" TIMESTAMP(3),
    "acknowledgedById" TEXT,
    "resolution" "AlertResolution" NOT NULL DEFAULT 'OPEN',
    "resolvedAt" TIMESTAMP(3),
    "resolvedById" TEXT,
    "resolutionNote" TEXT,

    CONSTRAINT "alerts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "management_actions" (
    "id" TEXT NOT NULL,
    "dealerId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "jobId" TEXT,
    "alertId" TEXT,
    "responsible" TEXT NOT NULL,
    "responsibleUserId" TEXT,
    "priority" "Priority" NOT NULL DEFAULT 'NORMAL',
    "dueAt" TIMESTAMP(3) NOT NULL,
    "status" "ActionStatus" NOT NULL DEFAULT 'OPEN',
    "escalated" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL,
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "management_actions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "management_action_comments" (
    "id" TEXT NOT NULL,
    "dealerId" TEXT NOT NULL,
    "actionId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "management_action_comments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "dealerId" TEXT,
    "title" TEXT NOT NULL,
    "body" TEXT,
    "link" TEXT,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reports" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "periodStart" TEXT NOT NULL,
    "periodEnd" TEXT NOT NULL,
    "dealerIds" TEXT[],
    "language" TEXT NOT NULL DEFAULT 'th',
    "format" "ReportFormat" NOT NULL,
    "status" "ReportStatus" NOT NULL DEFAULT 'PENDING',
    "filePath" TEXT,
    "fileSize" INTEGER,
    "error" TEXT,
    "generatedById" TEXT NOT NULL,
    "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dashboard_layouts" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "widgets" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dashboard_layouts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attachments" (
    "id" TEXT NOT NULL,
    "dealerId" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "jobId" TEXT,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "storagePath" TEXT NOT NULL,
    "uploadedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "attachments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" BIGSERIAL NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actorId" TEXT,
    "actorName" TEXT,
    "actorRole" TEXT,
    "dealerId" TEXT,
    "action" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entityId" TEXT,
    "before" JSONB,
    "after" JSONB,
    "ip" TEXT,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "system_settings" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedById" TEXT,

    CONSTRAINT "system_settings_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "backup_records" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "status" TEXT NOT NULL,
    "filePath" TEXT,
    "size" BIGINT,
    "checksum" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "verifyResult" TEXT,
    "error" TEXT,
    "startedById" TEXT,

    CONSTRAINT "backup_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "dealers_code_key" ON "dealers"("code");

-- CreateIndex
CREATE INDEX "service_centers_dealerId_idx" ON "service_centers"("dealerId");

-- CreateIndex
CREATE UNIQUE INDEX "service_centers_dealerId_code_key" ON "service_centers"("dealerId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "users_username_key" ON "users"("username");

-- CreateIndex
CREATE INDEX "users_dealerId_idx" ON "users"("dealerId");

-- CreateIndex
CREATE UNIQUE INDEX "regional_assignments_userId_dealerId_key" ON "regional_assignments"("userId", "dealerId");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_tokenHash_key" ON "sessions"("tokenHash");

-- CreateIndex
CREATE INDEX "sessions_userId_idx" ON "sessions"("userId");

-- CreateIndex
CREATE INDEX "login_attempts_key_createdAt_idx" ON "login_attempts"("key", "createdAt");

-- CreateIndex
CREATE INDEX "customers_dealerId_name_idx" ON "customers"("dealerId", "name");

-- CreateIndex
CREATE INDEX "customers_phone_idx" ON "customers"("phone");

-- CreateIndex
CREATE INDEX "customers_taxId_idx" ON "customers"("taxId");

-- CreateIndex
CREATE UNIQUE INDEX "customers_dealerId_code_key" ON "customers"("dealerId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "official_vehicle_model_master_sourceKey_key" ON "official_vehicle_model_master"("sourceKey");

-- CreateIndex
CREATE INDEX "official_vehicle_model_master_normalizedName_idx" ON "official_vehicle_model_master"("normalizedName");

-- CreateIndex
CREATE UNIQUE INDEX "model_aliases_alias_key" ON "model_aliases"("alias");

-- CreateIndex
CREATE INDEX "custom_model_requests_dealerId_status_idx" ON "custom_model_requests"("dealerId", "status");

-- CreateIndex
CREATE INDEX "vehicles_vin_idx" ON "vehicles"("vin");

-- CreateIndex
CREATE INDEX "vehicles_registration_idx" ON "vehicles"("registration");

-- CreateIndex
CREATE INDEX "vehicles_modelId_idx" ON "vehicles"("modelId");

-- CreateIndex
CREATE UNIQUE INDEX "vehicles_dealerId_vin_key" ON "vehicles"("dealerId", "vin");

-- CreateIndex
CREATE UNIQUE INDEX "service_jobs_jobNo_key" ON "service_jobs"("jobNo");

-- CreateIndex
CREATE INDEX "service_jobs_dealerId_status_idx" ON "service_jobs"("dealerId", "status");

-- CreateIndex
CREATE INDEX "service_jobs_dealerId_receivedAt_idx" ON "service_jobs"("dealerId", "receivedAt");

-- CreateIndex
CREATE INDEX "service_jobs_receivedAt_idx" ON "service_jobs"("receivedAt");

-- CreateIndex
CREATE INDEX "service_jobs_deliveredAt_idx" ON "service_jobs"("deliveredAt");

-- CreateIndex
CREATE INDEX "service_jobs_status_closedAt_idx" ON "service_jobs"("status", "closedAt");

-- CreateIndex
CREATE INDEX "service_jobs_vehicleId_idx" ON "service_jobs"("vehicleId");

-- CreateIndex
CREATE INDEX "job_transfers_dealerId_jobId_idx" ON "job_transfers"("dealerId", "jobId");

-- CreateIndex
CREATE UNIQUE INDEX "reception_inspections_jobId_key" ON "reception_inspections"("jobId");

-- CreateIndex
CREATE INDEX "job_status_history_dealerId_changedAt_idx" ON "job_status_history"("dealerId", "changedAt");

-- CreateIndex
CREATE INDEX "job_status_history_jobId_changedAt_idx" ON "job_status_history"("jobId", "changedAt");

-- CreateIndex
CREATE INDEX "diagnoses_dealerId_jobId_idx" ON "diagnoses"("dealerId", "jobId");

-- CreateIndex
CREATE INDEX "repair_tasks_dealerId_jobId_idx" ON "repair_tasks"("dealerId", "jobId");

-- CreateIndex
CREATE INDEX "repair_tasks_technicianId_status_idx" ON "repair_tasks"("technicianId", "status");

-- CreateIndex
CREATE INDEX "job_delays_dealerId_jobId_idx" ON "job_delays"("dealerId", "jobId");

-- CreateIndex
CREATE INDEX "job_delays_categoryCode_resolvedAt_idx" ON "job_delays"("categoryCode", "resolvedAt");

-- CreateIndex
CREATE INDEX "foton_ro_references_dealerId_roNumber_idx" ON "foton_ro_references"("dealerId", "roNumber");

-- CreateIndex
CREATE INDEX "foton_ro_references_roNumber_idx" ON "foton_ro_references"("roNumber");

-- CreateIndex
CREATE INDEX "foton_ro_references_dealerId_status_idx" ON "foton_ro_references"("dealerId", "status");

-- CreateIndex
CREATE INDEX "parts_order_lines_dealerId_partNumber_idx" ON "parts_order_lines"("dealerId", "partNumber");

-- CreateIndex
CREATE INDEX "parts_order_lines_partNumber_idx" ON "parts_order_lines"("partNumber");

-- CreateIndex
CREATE INDEX "parts_deliveries_dealerId_receivedAt_idx" ON "parts_deliveries"("dealerId", "receivedAt");

-- CreateIndex
CREATE INDEX "dealer_purchase_orders_dealerId_poNumber_idx" ON "dealer_purchase_orders"("dealerId", "poNumber");

-- CreateIndex
CREATE INDEX "dealer_purchase_orders_poNumber_idx" ON "dealer_purchase_orders"("poNumber");

-- CreateIndex
CREATE INDEX "warranty_claims_dealerId_status_idx" ON "warranty_claims"("dealerId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "warranty_claims_dealerId_claimNo_key" ON "warranty_claims"("dealerId", "claimNo");

-- CreateIndex
CREATE INDEX "quality_checks_dealerId_jobId_idx" ON "quality_checks"("dealerId", "jobId");

-- CreateIndex
CREATE INDEX "road_tests_dealerId_jobId_idx" ON "road_tests"("dealerId", "jobId");

-- CreateIndex
CREATE UNIQUE INDEX "vehicle_deliveries_jobId_key" ON "vehicle_deliveries"("jobId");

-- CreateIndex
CREATE INDEX "customer_follow_ups_dealerId_scheduledDate_status_idx" ON "customer_follow_ups"("dealerId", "scheduledDate", "status");

-- CreateIndex
CREATE UNIQUE INDEX "customer_follow_ups_jobId_dayOffset_key" ON "customer_follow_ups"("jobId", "dayOffset");

-- CreateIndex
CREATE INDEX "repeat_repair_candidates_dealerId_status_idx" ON "repeat_repair_candidates"("dealerId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "repeat_repair_candidates_jobId_previousJobId_key" ON "repeat_repair_candidates"("jobId", "previousJobId");

-- CreateIndex
CREATE UNIQUE INDEX "alerts_dedupeKey_key" ON "alerts"("dedupeKey");

-- CreateIndex
CREATE INDEX "alerts_dealerId_resolution_idx" ON "alerts"("dealerId", "resolution");

-- CreateIndex
CREATE INDEX "alerts_type_resolution_idx" ON "alerts"("type", "resolution");

-- CreateIndex
CREATE INDEX "management_actions_dealerId_status_idx" ON "management_actions"("dealerId", "status");

-- CreateIndex
CREATE INDEX "management_action_comments_actionId_idx" ON "management_action_comments"("actionId");

-- CreateIndex
CREATE INDEX "notifications_userId_readAt_idx" ON "notifications"("userId", "readAt");

-- CreateIndex
CREATE INDEX "reports_generatedById_generatedAt_idx" ON "reports"("generatedById", "generatedAt");

-- CreateIndex
CREATE INDEX "dashboard_layouts_userId_idx" ON "dashboard_layouts"("userId");

-- CreateIndex
CREATE INDEX "attachments_dealerId_entityType_entityId_idx" ON "attachments"("dealerId", "entityType", "entityId");

-- CreateIndex
CREATE INDEX "audit_logs_dealerId_at_idx" ON "audit_logs"("dealerId", "at");

-- CreateIndex
CREATE INDEX "audit_logs_entity_entityId_idx" ON "audit_logs"("entity", "entityId");

-- AddForeignKey
ALTER TABLE "dealers" ADD CONSTRAINT "dealers_regionalManagerId_fkey" FOREIGN KEY ("regionalManagerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_centers" ADD CONSTRAINT "service_centers_dealerId_fkey" FOREIGN KEY ("dealerId") REFERENCES "dealers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_dealerId_fkey" FOREIGN KEY ("dealerId") REFERENCES "dealers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "regional_assignments" ADD CONSTRAINT "regional_assignments_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "regional_assignments" ADD CONSTRAINT "regional_assignments_dealerId_fkey" FOREIGN KEY ("dealerId") REFERENCES "dealers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "official_vehicle_model_master" ADD CONSTRAINT "official_vehicle_model_master_internalCategoryCode_fkey" FOREIGN KEY ("internalCategoryCode") REFERENCES "internal_vehicle_categories"("code") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "model_aliases" ADD CONSTRAINT "model_aliases_modelId_fkey" FOREIGN KEY ("modelId") REFERENCES "official_vehicle_model_master"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_jobs" ADD CONSTRAINT "service_jobs_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "vehicles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_jobs" ADD CONSTRAINT "service_jobs_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_transfers" ADD CONSTRAINT "job_transfers_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "service_jobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reception_inspections" ADD CONSTRAINT "reception_inspections_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "service_jobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_status_history" ADD CONSTRAINT "job_status_history_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "service_jobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "diagnoses" ADD CONSTRAINT "diagnoses_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "service_jobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "repair_tasks" ADD CONSTRAINT "repair_tasks_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "service_jobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_delays" ADD CONSTRAINT "job_delays_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "service_jobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "foton_ro_references" ADD CONSTRAINT "foton_ro_references_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "service_jobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parts_order_lines" ADD CONSTRAINT "parts_order_lines_roId_fkey" FOREIGN KEY ("roId") REFERENCES "foton_ro_references"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parts_deliveries" ADD CONSTRAINT "parts_deliveries_lineId_fkey" FOREIGN KEY ("lineId") REFERENCES "parts_order_lines"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dealer_purchase_orders" ADD CONSTRAINT "dealer_purchase_orders_roId_fkey" FOREIGN KEY ("roId") REFERENCES "foton_ro_references"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dealer_purchase_orders" ADD CONSTRAINT "dealer_purchase_orders_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "service_jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warranty_claims" ADD CONSTRAINT "warranty_claims_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "service_jobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_checks" ADD CONSTRAINT "quality_checks_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "service_jobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "road_tests" ADD CONSTRAINT "road_tests_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "service_jobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_deliveries" ADD CONSTRAINT "vehicle_deliveries_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "service_jobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_follow_ups" ADD CONSTRAINT "customer_follow_ups_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "service_jobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "management_action_comments" ADD CONSTRAINT "management_action_comments_actionId_fkey" FOREIGN KEY ("actionId") REFERENCES "management_actions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
