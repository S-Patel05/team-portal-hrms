-- Safely convert the existing fictional Example Co demo roster from Pakistan + US
-- to India + US. This updates employee rows in place: primary keys, manager links,
-- team memberships, attendance references and employee user IDs remain unchanged.
-- Run only after taking a pg_dump backup.

BEGIN;

DO $$
DECLARE
  missing_codes text[];
BEGIN
  SELECT array_agg(v.employee_code)
    INTO missing_codes
  FROM (VALUES
    ('EMP-001'), ('EMP-002'), ('EMP-003'), ('EMP-004'), ('EMP-005'),
    ('EMP-006'), ('EMP-007'), ('EMP-008'), ('EMP-009'), ('EMP-010'),
    ('EMP-011'), ('EMP-012'), ('EMP-013'), ('EMP-014')
  ) AS v(employee_code)
  WHERE NOT EXISTS (
    SELECT 1 FROM employees e WHERE e.employee_code = v.employee_code
  );

  IF missing_codes IS NOT NULL THEN
    RAISE EXCEPTION 'Roster update stopped. Missing employee codes: %', array_to_string(missing_codes, ', ');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM shift_templates
    WHERE name IN ('Lahore day', 'India day') AND archived_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Roster update stopped. Could not find the existing Lahore day or India day shift template.';
  END IF;
END $$;

-- Keep the same employee codes and linked records, but give the India-based demo
-- employees new fictional Indian identities, locations and IST settings.
UPDATE employees AS e
SET
  first_name = r.first_name,
  last_name = r.last_name,
  work_name = NULL,
  display_name = r.display_name,
  work_email = r.work_email,
  designation = r.designation,
  department = r.department,
  city = r.city,
  country = 'India',
  timezone = 'Asia/Kolkata',
  pay_currency = 'INR',
  phone = NULL,
  address = r.city || ', India',
  emergency_contact_name = NULL,
  emergency_contact_phone = NULL,
  emergency_contact_relation = NULL,
  payment_mode = 'other',
  bank_name = NULL,
  bank_account_title = NULL,
  bank_account_enc = NULL,
  bank_account_last4 = NULL,
  pronouns = r.pronouns,
  bio = r.bio,
  updated_at = now()
FROM (VALUES
  ('EMP-002', 'Arjun',  'Mehta',   'Arjun Mehta',   'arjun.mehta@example.com',   'Senior Full-Stack Engineer',       'Technical Delivery', 'Ahmedabad',    'he/him', 'Full-stack engineer on client builds. Coordinates the India engineering team.'),
  ('EMP-003', 'Rohan',  'Patel',   'Rohan Patel',   'rohan.patel@example.com',   'Operations Manager',               'Operations',         'Gandhinagar',  'he/him', 'Runs India operations: hiring logistics, vendors and office coordination.'),
  ('EMP-004', 'Priya',  'Shah',    'Priya Shah',    'priya.shah@example.com',    'Engineering Lead',                  'Technical Delivery', 'Bengaluru',    'she/her', 'Runs delivery for Platform Engineering and the Atlas pod.'),
  ('EMP-005', 'Ananya', 'Desai',   'Ananya Desai',  'ananya.desai@example.com',  'HR & Operations Administrator',     'People & Operations','Ahmedabad',    'she/her', 'People, onboarding and operations for the India team.'),
  ('EMP-006', 'Kavya',  'Iyer',    'Kavya Iyer',    'kavya.iyer@example.com',    'Design Lead',                       'Product Design',     'Pune',         'she/her', 'Leads product design and the design team.'),
  ('EMP-007', 'Ishita', 'Rao',     'Ishita Rao',    'ishita.rao@example.com',    'Frontend Engineer',                 'Technical Delivery', 'Surat',        'she/her', 'Builds and maintains the web application experience.'),
  ('EMP-008', 'Dev',    'Mehta',   'Dev Mehta',     'dev.mehta@example.com',     'Backend Engineer',                  'Technical Delivery', 'Vadodara',     'he/him', 'Builds and maintains backend services and integrations.'),
  ('EMP-009', 'Neha',   'Kapoor',  'Neha Kapoor',   'neha.kapoor@example.com',   'Product Designer',                  'Product Design',     'Mumbai',       'she/her', 'Designs product flows and interface systems.'),
  ('EMP-010', 'Kunal',  'Joshi',   'Kunal Joshi',   'kunal.joshi@example.com',   'QA Engineer',                       'Technical Delivery', 'Hyderabad',    'he/him', 'Tests product releases and maintains quality checks.'),
  ('EMP-011', 'Diya',   'Trivedi', 'Diya Trivedi',  'diya.trivedi@example.com',  'Business Analyst',                  'Client Delivery',    'Ahmedabad',    'she/her', 'Coordinates requirements and client delivery analysis.'),
  ('EMP-013', 'Aditya', 'Nair',    'Aditya Nair',   'aditya.nair@example.com',   'DevOps Engineer',                   'Technical Delivery', 'Pune',         'he/him', 'Maintains deployment pipelines and development infrastructure.'),
  ('EMP-014', 'Riya',   'Patel',   'Riya Patel',    'riya.patel@example.com',    'QA Automation Engineer',            'Technical Delivery', 'Gandhinagar',  'she/her', 'Builds and maintains automated quality checks.')
) AS r(employee_code, first_name, last_name, display_name, work_email, designation, department, city, pronouns, bio)
WHERE e.employee_code = r.employee_code;

-- Keep Better Auth user IDs and sessions intact while making the linked user
-- names/emails match the updated employee records.
UPDATE users AS u
SET
  email = e.work_email,
  name = e.display_name,
  updated_at = now()
FROM employees AS e
WHERE e.user_id = u.id
  AND e.employee_code IN (
    'EMP-002','EMP-003','EMP-004','EMP-005','EMP-006','EMP-007',
    'EMP-008','EMP-009','EMP-010','EMP-011','EMP-013','EMP-014'
  );

-- Apply a standard Monday-Friday 9:00 AM-6:00 PM IST schedule to the India roster.
INSERT INTO employee_work_schedules (employee_id, start_time, end_time, work_days, note)
SELECT e.id, '09:00', '18:00', '[1,2,3,4,5]'::jsonb, 'India office hours (IST)'
FROM employees e
WHERE e.employee_code IN (
  'EMP-002','EMP-003','EMP-004','EMP-005','EMP-006','EMP-007',
  'EMP-008','EMP-009','EMP-010','EMP-011','EMP-013','EMP-014'
)
ON CONFLICT (employee_id) DO UPDATE
SET start_time = EXCLUDED.start_time,
    end_time = EXCLUDED.end_time,
    work_days = EXCLUDED.work_days,
    note = EXCLUDED.note,
    updated_at = now();

-- Rename the old default Lahore shift to the India day shift.
UPDATE shift_templates
SET is_default = false, updated_at = now()
WHERE is_default = true AND archived_at IS NULL;

UPDATE shift_templates
SET name = 'India day',
    description = 'Standard India office day. Default for anyone without an assignment.',
    timezone = 'Asia/Kolkata',
    start_local = '09:00',
    end_local = '18:00',
    work_days = '[1,2,3,4,5]'::jsonb,
    break_minutes = 60,
    grace_late_minutes = 10,
    grace_early_minutes = 10,
    is_default = true,
    updated_at = now()
WHERE name = 'Lahore day' AND archived_at IS NULL;

-- If this script is run after the shift was already renamed, keep the India template correct.
UPDATE shift_templates
SET description = 'Standard India office day. Default for anyone without an assignment.',
    timezone = 'Asia/Kolkata',
    start_local = '09:00',
    end_local = '18:00',
    work_days = '[1,2,3,4,5]'::jsonb,
    break_minutes = 60,
    grace_late_minutes = 10,
    grace_early_minutes = 10,
    is_default = true,
    updated_at = now()
WHERE name = 'India day' AND archived_at IS NULL;

-- Keep New York shifts for the two US employees; move all India employee assignments
-- away from any old Pakistan/US-overlap assignments and onto India day.
UPDATE shift_assignments AS sa
SET shift_template_id = st.id,
    note = 'India office hours (IST)'
FROM employees AS e, shift_templates AS st
WHERE sa.employee_id = e.id
  AND st.name = 'India day'
  AND st.archived_at IS NULL
  AND e.employee_code IN (
    'EMP-002','EMP-003','EMP-004','EMP-005','EMP-006','EMP-007',
    'EMP-008','EMP-009','EMP-010','EMP-011','EMP-013','EMP-014'
  );

-- Retire the old PKT-specific night shift from the active template list.
UPDATE shift_templates
SET is_default = false,
    archived_at = COALESCE(archived_at, now()),
    updated_at = now()
WHERE name = 'PKT night' AND archived_at IS NULL;

-- Keep the seeded HR request titles consistent with the renamed employees.
UPDATE approval_requests AS ar
SET title = CASE e.employee_code
  WHEN 'EMP-009' THEN 'Profile change for Neha Kapoor'
  WHEN 'EMP-010' THEN 'Profile change for Kunal Joshi'
  ELSE ar.title
END
FROM employees AS e
WHERE ar.subject_id = e.id::text
  AND ar.type = 'org.profile_change'
  AND e.employee_code IN ('EMP-009', 'EMP-010');

COMMIT;

-- Final verification: the India roster should show India / Asia/Kolkata / INR.
SELECT employee_code, display_name, work_email, designation, city, country, timezone, pay_currency, role
FROM employees
WHERE employee_code IN (
  'EMP-001','EMP-002','EMP-003','EMP-004','EMP-005','EMP-006','EMP-007',
  'EMP-008','EMP-009','EMP-010','EMP-011','EMP-012','EMP-013','EMP-014'
)
ORDER BY employee_code;
