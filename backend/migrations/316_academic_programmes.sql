CREATE TABLE academic_programmes (
  school_id uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  code text NOT NULL CHECK (length(code) BETWEEN 2 AND 80 AND code=upper(trim(code))),
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 120),
  award text NOT NULL DEFAULT '' CHECK (length(award)<=100),
  department_id uuid,
  revision integer NOT NULL CHECK (revision>0),
  updated_by uuid NOT NULL REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(school_id,id),
  UNIQUE(school_id,code),
  UNIQUE(school_id,id,code),
  FOREIGN KEY(school_id,department_id) REFERENCES organization_nodes(school_id,id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX academic_programme_department_idx ON academic_programmes(school_id,department_id) WHERE department_id IS NOT NULL;

CREATE TABLE academic_programme_commands (
  school_id uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES users(id),
  request_id uuid NOT NULL,
  request_hash text NOT NULL,
  result jsonb NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(school_id,actor_id,request_id)
);

ALTER TABLE learning_offering_academic_contexts ADD COLUMN programme_id uuid,
  ADD CONSTRAINT course_programme_key_required CHECK (programme_id IS NULL OR programme_key IS NOT NULL),
  ADD FOREIGN KEY(school_id,programme_id,programme_key) REFERENCES academic_programmes(school_id,id,code);
CREATE INDEX course_programme_idx ON learning_offering_academic_contexts(school_id,programme_id) WHERE programme_id IS NOT NULL;
