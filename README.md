# 우주접

메인에서 이상형 월드컵을 만들고, 다른 컴퓨터에서 팀원이 저장한 대진을 열어 이어갈 수 있는 사이트입니다. 웹페이지는 GitHub Pages에서 제공하고 팀 계정, 대진 데이터, 비공개 이미지는 Supabase 프로젝트 한 곳에서 관리합니다.

## 미리 보기

압축을 풀고 `docs/index.html`을 열면 메인 화면을 볼 수 있습니다. PDF 불러오기, 유튜브 재생과 팀 연결은 배포된 주소에서 확인하세요. 로컬 서버로 확인하려면 Python 3이 설치된 PC에서 이 폴더를 열고 다음 명령을 실행한 뒤 [미리 보기](http://127.0.0.1:8080/)를 여세요.

```sh
python -m http.server 8080 --bind 127.0.0.1 --directory docs
```

## 1. 팀 보관함 연결

1. [Supabase 대시보드](https://supabase.com/dashboard)에서 우주접 전용 프로젝트를 만듭니다.
2. **SQL Editor → New query**에서 `setup/team.sql` 내용을 모두 붙여 넣고 **Run**을 누릅니다. 팀원 명단, 월드컵 테이블, 비공개 이미지 저장소와 접근 정책이 생성됩니다.
3. **Authentication → Users → Add user → Create new user**에서 본인과 팀원마다 이메일과 개별 비밀번호로 계정을 만들고 이메일 확인을 완료하세요. 관리자가 직접 계정을 만들 경우 Auto Confirm User를 선택할 수 있습니다. 이 사이트에는 로그인 창만 있습니다.
4. SQL Editor에서 아래 두 예시 이메일을 실제 가입 이메일로 바꿔 실행하세요. 이 단계는 대시보드에서만 실행합니다. 가입된 계정 중 명단에 등록된 계정만 공유 자료에 접근합니다.

```sql
insert into uju_private.members (user_id)
select id from auth.users where lower(email) in ('first@example.com','second@example.com')
on conflict do nothing;

select email from auth.users join uju_private.members on id = user_id;
```

5. Supabase의 **Connect** 또는 프로젝트 설정에서 Project URL과 **Publishable key**를 복사해 `docs/worldcup/config.js`의 빈 따옴표 두 곳에 넣고 저장하세요. 모든 팀원이 같은 프로젝트를 사용합니다. 공개 사이트에는 `sb_publishable_`로 시작하는 키만 넣으세요. 비밀번호, secret 키, service_role 키와 팀원 명단은 GitHub에 올리지 마세요.

```js
window.UJU_TEAM = {
  url: 'https://프로젝트ID.supabase.co',
  publishableKey: 'sb_publishable_여기에공개키'
};
```

팀원 권한을 회수하려면 아래 예시 이메일을 바꿔 SQL Editor에서 실행합니다. 각 기기에 이미 받은 사본은 기기에서 별도로 삭제할 수 있습니다.

```sql
delete from uju_private.members where user_id in
(select id from auth.users where lower(email) = 'former@example.com');
```

## 2. GitHub에 올리기

1. [GitHub Desktop](https://desktop.github.com/)에서 **File → New repository**를 선택합니다. 저장소 이름은 예를 들어 `ujujeop`으로 지정합니다.
2. 새 저장소 폴더에 이 안내서와 같은 위치의 `docs`, `setup`, `README.md`를 복사합니다. 저장소 최상단에서 `docs/index.html`이 바로 보여야 합니다. PDF 관련 파일이 많아 폴더 전체를 한 번에 복사하는 방법이 편합니다.
3. **Commit to main → Publish repository**를 누르고 GitHub Pages를 사용할 수 있는 공개 범위를 선택합니다.
4. GitHub 웹사이트의 저장소 **Settings → Pages**에서 **Deploy from a branch → main → /docs → Save**를 선택합니다.
5. 배포가 끝나면 Pages에 표시되는 주소를 팀원들에게 전달하세요. 예를 들어 메인은 `https://계정명.github.io/ujujeop/`, 월드컵은 `https://계정명.github.io/ujujeop/worldcup/`입니다. 공개 설정값을 나중에 바꿨다면 GitHub Desktop에서 커밋하고 **Push origin**을 누르세요.

## 3. 기존 월드컵 옮기기와 팀 사용법

- 기존 PC용 PickCup에서 **내 월드컵 → 원본 내보내기**를 누릅니다. 사이트에서 **파일 가져오기 → 파일 가져오기**로 해당 원본 또는 원본 데이터가 포함된 PickCup PDF를 불러옵니다.
- 편집이나 대결 중 **팀에 저장**을 누르고 로그인 후 현재 제목을 확인한 뒤 **팀에 저장**을 누릅니다. 완료 문구가 뜨면 다른 기기의 **팀 보관함**에서 해당 제목을 열 수 있습니다. 열 때 이 브라우저에도 작업 사본이 생깁니다.
- 브라우저에는 작업 중 자동 저장됩니다. 수정한 대진과 진행 상황을 팀원에게 넘길 때는 **팀에 저장 → 변경 사항 저장**을 누르세요. 팀원은 **새로고침 → 열기**로 최신본을 받습니다. 페이지를 새로 열면 팀 로그인도 다시 합니다.
- 두 사람이 동시에 같은 주제를 수정하면 나중에 저장한 사람이 **새 사본으로 저장**할 수 있습니다. 내 월드컵에서 삭제하면 해당 브라우저의 사본만 삭제됩니다.
- 공용 PC에서는 팀 보관함에서 로그아웃한 뒤 **내 월드컵**에서 작업 사본도 삭제하세요. 팀원은 모든 공유 월드컵을 열고 수정할 수 있습니다.
- 팀 보관함에서 해당 월드컵 옆 **삭제**를 누르고 본인의 로그인 비밀번호를 다시 입력하면 팀 전체의 공유본이 삭제됩니다. 다른 팀원이 먼저 수정했다면 최신본을 확인한 뒤 다시 시도하세요. 각 기기의 사본과 여러 월드컵에서 함께 쓰는 저장소 이미지는 유지됩니다.
- 연결 확인은 브라우저 두 곳에서 각각 다른 계정으로 로그인하고, 이미지 두 장을 넣은 월드컵을 저장한 뒤 다른 쪽에서 열어 후보와 대진을 비교하면 됩니다.

## 페이지 추가

새 페이지는 `docs/새페이지이름/index.html`에 만들고 메인 `docs/index.html`의 내비게이션에 상대 경로로 연결하세요. 로고와 배너는 `docs/assets/`, 공통 색상과 헤더 스타일은 `docs/assets/site.css`에 있습니다.

[GitHub Pages 설정](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site) · [Supabase 공개 키](https://supabase.com/docs/guides/getting-started/api-keys) · [저장소 접근 정책](https://supabase.com/docs/guides/storage/security/access-control)
