export interface AcademicProgramme {
  school_id: string;
  id: string;
  revision: number;
  code: string;
  name: string;
  award: string;
  department_id: string | null;
}

export interface AcademicProgrammeOption {
  id: string;
  code: string;
  name: string;
  award: string;
  department_name: string | null;
}

export interface AcademicProgrammeCatalogue {
  school_id: string;
  programmes: Array<AcademicProgramme & { department_name: string | null }>;
  departments: Array<{ id: string; name: string }>;
}

export interface AcademicProgrammeReceipt extends AcademicProgramme {
  request_id: string;
}
