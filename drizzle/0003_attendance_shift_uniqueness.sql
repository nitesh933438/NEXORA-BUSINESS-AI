ALTER TABLE "employees" ADD COLUMN IF NOT EXISTS "shift_id" integer;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "employees" ADD CONSTRAINT "employees_shift_id_shifts_id_fk" FOREIGN KEY ("shift_id") REFERENCES "public"."shifts"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "employees_shift_idx" ON "employees" USING btree ("shift_id");
--> statement-breakpoint
DO $$
DECLARE
  grp RECORD;
  winner_rec RECORD;
  loser_ids integer[];
  merged_check_in timestamp;
  merged_check_out timestamp;
  merged_working_minutes integer;
  merged_late_minutes integer;
  merged_early_exit_minutes integer;
  merged_shift_id integer;
  merged_check_in_loc text;
  merged_check_out_loc text;
  merged_reason text;
  merged_approved_by text;
  merged_is_correction boolean;
  has_breaks_table boolean;
  has_audit_table boolean;
BEGIN
  SELECT to_regclass('public.attendance_breaks') IS NOT NULL INTO has_breaks_table;
  SELECT to_regclass('public.audit_logs') IS NOT NULL INTO has_audit_table;

  FOR grp IN
    SELECT organization_id, employee_id, date
    FROM "attendance"
    GROUP BY organization_id, employee_id, date
    HAVING COUNT(*) > 1
  LOOP
    SELECT a.*
    INTO winner_rec
    FROM "attendance" a
    WHERE a.organization_id = grp.organization_id
      AND a.employee_id = grp.employee_id
      AND a.date = grp.date
    ORDER BY
      (CASE WHEN a.check_in IS NOT NULL AND a.check_out IS NOT NULL THEN 4
            WHEN a.check_in IS NOT NULL OR a.check_out IS NOT NULL THEN 3
            WHEN coalesce(a.total_working_minutes, 0) > 0 THEN 2
            ELSE 0 END) DESC,
      (CASE lower(coalesce(a.status, ''))
            WHEN 'present' THEN 5
            WHEN 'remote' THEN 5
            WHEN 'late' THEN 5
            WHEN 'half_day' THEN 4
            WHEN 'holiday' THEN 3
            WHEN 'on_leave' THEN 2
            WHEN 'absent' THEN 1
            ELSE 0 END) DESC,
      coalesce(a.total_working_minutes, 0) DESC,
      coalesce(a.is_correction, false) DESC,
      a.id DESC
    LIMIT 1;

    SELECT array_agg(a.id ORDER BY a.id ASC)
    INTO loser_ids
    FROM "attendance" a
    WHERE a.organization_id = grp.organization_id
      AND a.employee_id = grp.employee_id
      AND a.date = grp.date
      AND a.id <> winner_rec.id;

    IF loser_ids IS NULL OR array_length(loser_ids, 1) IS NULL THEN
      CONTINUE;
    END IF;

    SELECT
      MIN(a.check_in),
      MAX(a.check_out),
      GREATEST(0, MAX(coalesce(a.total_working_minutes, 0))),
      GREATEST(0, MAX(coalesce(a.late_minutes, 0))),
      GREATEST(0, MAX(coalesce(a.early_exit_minutes, 0))),
      bool_or(coalesce(a.is_correction, false))
    INTO
      merged_check_in,
      merged_check_out,
      merged_working_minutes,
      merged_late_minutes,
      merged_early_exit_minutes,
      merged_is_correction
    FROM "attendance" a
    WHERE a.organization_id = grp.organization_id
      AND a.employee_id = grp.employee_id
      AND a.date = grp.date;

    IF merged_working_minutes = 0 AND merged_check_in IS NOT NULL AND merged_check_out IS NOT NULL AND merged_check_out > merged_check_in THEN
      merged_working_minutes := GREATEST(0, floor(extract(epoch FROM (merged_check_out - merged_check_in)) / 60)::integer);
    END IF;

    SELECT coalesce(
      winner_rec.shift_id,
      (SELECT a.shift_id FROM "attendance" a
       WHERE a.id = ANY(loser_ids) AND a.shift_id IS NOT NULL
       ORDER BY a.id DESC LIMIT 1)
    ) INTO merged_shift_id;

    SELECT coalesce(
      NULLIF(trim(coalesce(winner_rec.check_in_loc, '')), ''),
      (SELECT NULLIF(trim(coalesce(a.check_in_loc, '')), '') FROM "attendance" a
       WHERE a.id = ANY(loser_ids) AND NULLIF(trim(coalesce(a.check_in_loc, '')), '') IS NOT NULL
       ORDER BY a.id ASC LIMIT 1)
    ) INTO merged_check_in_loc;

    SELECT coalesce(
      NULLIF(trim(coalesce(winner_rec.check_out_loc, '')), ''),
      (SELECT NULLIF(trim(coalesce(a.check_out_loc, '')), '') FROM "attendance" a
       WHERE a.id = ANY(loser_ids) AND NULLIF(trim(coalesce(a.check_out_loc, '')), '') IS NOT NULL
       ORDER BY a.id DESC LIMIT 1)
    ) INTO merged_check_out_loc;

    SELECT coalesce(
      NULLIF(trim(coalesce(winner_rec.correction_approved_by, '')), ''),
      (SELECT NULLIF(trim(coalesce(a.correction_approved_by, '')), '') FROM "attendance" a
       WHERE a.id = ANY(loser_ids) AND NULLIF(trim(coalesce(a.correction_approved_by, '')), '') IS NOT NULL
       ORDER BY a.id DESC LIMIT 1)
    ) INTO merged_approved_by;

    SELECT NULLIF(string_agg(DISTINCT trim(a.correction_reason), ' | '), '')
    INTO merged_reason
    FROM "attendance" a
    WHERE a.organization_id = grp.organization_id
      AND a.employee_id = grp.employee_id
      AND a.date = grp.date
      AND NULLIF(trim(coalesce(a.correction_reason, '')), '') IS NOT NULL;

    UPDATE "attendance"
    SET
      check_in = merged_check_in,
      check_out = merged_check_out,
      total_working_minutes = merged_working_minutes,
      late_minutes = merged_late_minutes,
      early_exit_minutes = merged_early_exit_minutes,
      shift_id = merged_shift_id,
      check_in_loc = merged_check_in_loc,
      check_out_loc = merged_check_out_loc,
      correction_reason = merged_reason,
      correction_approved_by = merged_approved_by,
      is_correction = merged_is_correction
    WHERE id = winner_rec.id;

    IF has_breaks_table THEN
      UPDATE "attendance_breaks"
      SET attendance_id = winner_rec.id
      WHERE attendance_id = ANY(loser_ids);
    END IF;

    IF has_audit_table THEN
      INSERT INTO "audit_logs" ("organization_id", "actor_email", "action", "entity_type", "entity_id", "metadata_json")
      VALUES (
        grp.organization_id,
        'system@migration',
        'ATTENDANCE_DUPLICATE_RECONCILED',
        'attendance',
        winner_rec.id::text,
        json_build_object(
          'employeeId', grp.employee_id,
          'date', grp.date,
          'survivingAttendanceId', winner_rec.id,
          'mergedDuplicateIds', loser_ids,
          'preservedStatus', winner_rec.status
        )::text
      );
    END IF;

    DELETE FROM "attendance" WHERE id = ANY(loser_ids);
  END LOOP;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "attendance_org_emp_date_uidx" ON "attendance" USING btree ("organization_id","employee_id","date");
