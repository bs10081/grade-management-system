"""
測試分組服務
"""
import pytest

from grade_tui.database.connection import DatabaseConnection
from grade_tui.services.student import StudentService
from grade_tui.services.group_service import GroupService


@pytest.fixture
def db(tmp_path):
    """測試用資料庫"""
    db_path = tmp_path / "test_groups.db"
    db = DatabaseConnection(db_path)
    db.initialize_schema()

    # 建立測試用班級和使用者
    db.execute("INSERT INTO users (username, display_name, role) VALUES (?, ?, ?)",
               ("test_teacher", "測試老師", "teacher"))
    db.execute("INSERT INTO classes (name, year, semester, created_by) VALUES (?, ?, ?, ?)",
               ("測試班級", 2026, 1, 1))

    yield db

    db.close()


@pytest.fixture
def student_service(db):
    """學生服務實例"""
    return StudentService(db)


@pytest.fixture
def group_service(db):
    """分組服務實例"""
    return GroupService(db)


@pytest.fixture
def setup_students(student_service, db):
    """建立測試用學生資料"""
    # 建立 10 名測試學生（模擬不同學號尾數）
    test_students = [
        ("113213002", "學生A", "資管系2"),  # (002 // 2) % 10 = 1
        ("113213015", "學生B", "資管系2"),  # (015 // 2) % 10 = 7
        ("113213020", "學生C", "資管系2"),  # (020 // 2) % 10 = 0
        ("113213033", "學生D", "資管系2"),  # (033 // 2) % 10 = 6
        ("113213044", "學生E", "資管系2"),  # (044 // 2) % 10 = 2
        ("113213057", "學生F", "資管系2"),  # (057 // 2) % 10 = 8
        ("113213061", "學生G", "資管系2"),  # (061 // 2) % 10 = 0
        ("113213078", "學生H", "資管系2"),  # (078 // 2) % 10 = 9
        ("113213089", "學生I", "資管系2"),  # (089 // 2) % 10 = 4
        ("113213099", "學生J", "資管系2"),  # (099 // 2) % 10 = 9
    ]

    students = []
    for student_id, name, department in test_students:
        student = student_service.create_student(
            student_id=student_id,
            name=name,
            department=department
        )
        students.append(student)

        # 將學生加入班級
        db.execute(
            "INSERT INTO class_students (class_id, student_id) VALUES (?, ?)",
            (1, student.id)
        )

    return students


def test_calculate_group(group_service):
    """測試分組計算公式"""
    # 測試基本計算
    assert group_service._calculate_group("113213002") == 1
    assert group_service._calculate_group("113213015") == 7
    assert group_service._calculate_group("113213020") == 0
    assert group_service._calculate_group("113213065") == 2

    # 測試邊界值
    assert group_service._calculate_group("113213001") == 0
    assert group_service._calculate_group("113213099") == 9


def test_balance_groups(group_service):
    """測試平衡分組"""
    # 建立不平衡的分組
    groups = {
        0: [{"id": 1, "name": "A", "is_adjusted": False},
            {"id": 2, "name": "B", "is_adjusted": False},
            {"id": 3, "name": "C", "is_adjusted": False}],
        1: [{"id": 4, "name": "D", "is_adjusted": False}],
        2: [],
        3: [],
        4: [],
        5: [],
        6: [],
        7: [],
        8: [],
        9: []
    }

    # 平衡後應該更均勻
    balanced = group_service._balance_groups(groups)

    non_empty_sizes = sorted(len(members) for members in balanced.values() if members)

    # 4 名學生應該平衡成 4 個非空組，且每組差距不超過 1
    assert non_empty_sizes == [1, 1, 1, 1]

    # 檢查有學生被標記為 is_adjusted
    all_students = []
    for members in balanced.values():
        all_students.extend(members)

    adjusted_count = sum(1 for s in all_students if s["is_adjusted"])
    assert adjusted_count > 0


def test_create_groups_uses_student_count_as_group_cap(group_service, student_service, db):
    """測試少於 10 人時，目標組數為學生數"""
    test_students = [
        ("113213020", "學生A", "資管系2"),
        ("113213040", "學生B", "資管系2"),
        ("113213060", "學生C", "資管系2"),
    ]

    for student_id, name, department in test_students:
        student = student_service.create_student(
            student_id=student_id,
            name=name,
            department=department
        )
        db.execute(
            "INSERT INTO class_students (class_id, student_id) VALUES (?, ?)",
            (1, student.id)
        )

    groups = group_service.create_season_ai_workflow_groups(class_id=1)
    group_sizes = [len(group_service.get_group_members(group.id)) for group in groups]

    assert len(groups) == 3
    assert sorted(group_sizes) == [1, 1, 1]


def test_create_groups(group_service, setup_students):
    """測試建立分組"""
    groups = group_service.create_season_ai_workflow_groups(class_id=1)

    # 應該建立最多 10 個分組（可能某些組為空）
    assert len(groups) <= 10
    assert len(groups) > 0

    # 每個分組應該有名稱
    for group in groups:
        assert group.name.startswith("第")
        assert "組" in group.name

    # 總成員數應該等於學生數
    total_members = 0
    for group in groups:
        members = group_service.get_group_members(group.id)
        total_members += len(members)

    assert total_members == 10  # 我們建立了 10 名學生


def test_get_group_members(group_service, setup_students):
    """測試取得分組成員"""
    # 先建立分組
    groups = group_service.create_season_ai_workflow_groups(class_id=1)

    # 取得第一組的成員
    if groups:
        members = group_service.get_group_members(groups[0].id)

        # 應該有成員
        assert len(members) > 0

        # 每個成員應該是 (Student, GroupMember) 元組
        for student, member in members:
            assert student.student_id is not None
            assert student.name is not None
            assert member.group_id == groups[0].id
            assert isinstance(member.student_id, int)
            assert member.student_id == student.id
            assert member.student_id != student.student_id
            assert isinstance(member.is_adjusted, bool)


def test_clear_groups(group_service, setup_students):
    """測試清除分組"""
    # 先建立分組
    groups = group_service.create_season_ai_workflow_groups(class_id=1)
    assert len(groups) > 0

    # 清除分組
    count = group_service.clear_groups(class_id=1)
    assert count > 0

    # 確認已清除
    groups_after = group_service.get_groups(class_id=1)
    assert len(groups_after) == 0


def test_has_groups(group_service, setup_students):
    """測試檢查是否有分組"""
    # 初始應該沒有分組
    assert not group_service.has_groups(class_id=1)

    # 建立分組後應該有
    group_service.create_season_ai_workflow_groups(class_id=1)
    assert group_service.has_groups(class_id=1)

    # 清除後應該沒有
    group_service.clear_groups(class_id=1)
    assert not group_service.has_groups(class_id=1)


def test_group_balance_with_real_data(group_service, setup_students):
    """測試分組平衡（使用真實資料）"""
    groups = group_service.create_season_ai_workflow_groups(class_id=1)

    # 計算每組人數
    sizes = []
    for group in groups:
        members = group_service.get_group_members(group.id)
        sizes.append(len(members))

    # 檢查人數分佈
    max_size = max(sizes)
    min_size = min(sizes) if min(sizes) > 0 else max(sizes)

    # 最大組和最小組相差應該 <= 1（已平衡）
    assert max_size - min_size <= 1


def test_export_to_excel(group_service, setup_students, tmp_path):
    """測試匯出到 Excel（單一工作表）"""
    # 先建立分組
    group_service.create_season_ai_workflow_groups(class_id=1)

    # 匯出到 Excel
    excel_path = tmp_path / "exports" / "nested" / "test_groups.xlsx"
    result = group_service.export_to_excel(class_id=1, excel_path=excel_path)

    # 驗證結果
    assert result["exported_count"] > 0
    assert result["total_students"] == 10
    assert excel_path.exists()
    assert excel_path.parent.exists()

    # 驗證 Excel 內容
    import openpyxl
    workbook = openpyxl.load_workbook(excel_path)

    # 應該只有一個工作表
    assert len(workbook.sheetnames) == 1
    assert workbook.sheetnames[0] == "分組名單"

    # 檢查工作表內容
    sheet = workbook.active
    assert sheet.cell(1, 1).value == "Season AI Workflow 分組名單"
    assert "建立時間" in sheet.cell(2, 1).value

    # 檢查表頭
    assert sheet.cell(4, 1).value == "組別"
    assert sheet.cell(4, 2).value == "學號"
    assert sheet.cell(4, 3).value == "姓名"
    assert sheet.cell(4, 4).value == "系所"
    assert sheet.cell(4, 5).value == "備註"

    # 檢查至少有學生資料
    assert sheet.cell(5, 1).value is not None  # 第一個學生的組別
    assert sheet.cell(5, 2).value is not None  # 第一個學生的學號

    workbook.close()


def test_export_without_groups(group_service, tmp_path):
    """測試沒有分組時匯出應該失敗"""
    excel_path = tmp_path / "test_groups.xlsx"

    with pytest.raises(ValueError, match="沒有分組資料"):
        group_service.export_to_excel(class_id=1, excel_path=excel_path)


def test_export_to_excel_raises_domain_error_when_directory_creation_fails(
    group_service,
    setup_students,
    tmp_path,
    monkeypatch
):
    """測試建立匯出目錄失敗時，會轉成一致的 domain error"""
    group_service.create_season_ai_workflow_groups(class_id=1)

    excel_path = tmp_path / "blocked" / "test_groups.xlsx"
    path_type = type(excel_path.parent)
    original_mkdir = path_type.mkdir

    def failing_mkdir(self, mode=0o777, parents=False, exist_ok=False):
        if self == excel_path.parent:
            raise OSError("permission denied")
        return original_mkdir(self, mode=mode, parents=parents, exist_ok=exist_ok)

    monkeypatch.setattr(path_type, "mkdir", failing_mkdir)

    with pytest.raises(ValueError, match="無法建立匯出目錄"):
        group_service.export_to_excel(class_id=1, excel_path=excel_path)
