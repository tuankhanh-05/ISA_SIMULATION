# MÔ PHỎNG QUY TRÌNH CÔNG NGHIỆP – KẾT NỐI PLC SIEMENS S7-1500

Ứng dụng mô phỏng quy trình công nghiệp trên nền tảng web, cho phép bố trí thiết bị, nối đường ống, chạy mô phỏng quá trình và trao đổi dữ liệu hai chiều với PLC Siemens S7-1500 thông qua Node.js Gateway.

Ứng dụng gồm hai phần chính:

- **Giao diện mô phỏng:** React, TypeScript, Vite và React Flow.
- **PLC Gateway:** Node.js, Express và thư viện `nodes7` để giao tiếp S7 qua TCP.

> Lưu ý: Các giá trị phản hồi thiết bị được tạo bởi mô hình mô phỏng trên trình duyệt. Chúng không phải số đo trực tiếp từ thiết bị công nghiệp thật.

## 1. Chức năng chính

### 1.1. Thiết kế sơ đồ công nghệ

- Kéo thả thiết bị từ thư viện thiết bị vào vùng làm việc.
- Di chuyển, chọn và chỉnh sửa thiết bị trên sơ đồ.
- Nối các thiết bị bằng đường ống để tạo tuyến công nghệ.
- Cấu hình các thuộc tính đường ống như đường kính, chiều dài, vật liệu, môi chất và chiều dòng chảy.
- Chỉnh sửa thông số của thiết bị trong bảng thuộc tính.
- Lưu sơ đồ ra tệp JSON và mở lại project đã lưu.

### 1.2. Các thiết bị có trong thư viện

| Thiết bị | Chức năng mô phỏng |
|---|---|
| Buffer Tank (bồn đệm) | Chứa chất lỏng; theo dõi thể tích, mức chất lỏng và nhiệt độ. Bồn mới được tạo ở trạng thái rỗng. |
| Ingredient Tank (bồn nguyên liệu) | Nguồn cấp chất lỏng, được mô hình hóa luôn đầy. |
| Centrifugal Pump (bơm ly tâm) | Mô phỏng trạng thái chạy, tốc độ, lưu lượng và các đại lượng liên quan đến bơm. |
| Control Valve (van ON/OFF) | Mô phỏng quá trình đóng/mở van theo thời gian hành trình đã cài đặt. |
| Mixing Tank (bồn khuấy) | Mô phỏng bồn chứa có cánh khuấy, tốc độ khuấy và thời gian khuấy. |
| Heating HX-301 (bộ gia nhiệt) | Mô phỏng sự thay đổi nhiệt độ khi nhận lệnh gia nhiệt hoặc gia nhiệt trước. |
| Cooling HX-302 (bộ làm mát) | Mô phỏng sự thay đổi nhiệt độ khi nhận lệnh làm mát hoặc làm mát trước. |
| Sensor (cảm biến) | Cung cấp giá trị quá trình mô phỏng và trạng thái lỗi để gửi về PLC. |

### 1.3. Mô phỏng quá trình

- Mô phỏng được cập nhật theo chu kỳ thời gian; có thể điều chỉnh tốc độ mô phỏng.
- Chỉ bơm đang hoạt động mới tạo dòng chảy trên tuyến ống. Đường đi của chất lỏng còn phụ thuộc vào kết nối và trạng thái mở của van.
- Mô hình bơm tính lưu lượng theo giá trị Pump CV (0–100%) và lưu lượng cực đại đã cấu hình, khi có tuyến chuyển chất lỏng hợp lệ.
- Van di chuyển dần giữa trạng thái đóng và mở theo thông số thời gian hành trình.
- Bộ gia nhiệt và bộ làm mát thay đổi nhiệt độ theo lệnh PLC, giá trị PID và tốc độ gia nhiệt/làm mát tối đa đã cấu hình.
- Khi bộ gia nhiệt hoặc làm mát tắt, nhiệt độ đầu ra tiến dần về nhiệt độ môi trường theo hệ số hồi nhiệt đã cài đặt.
- Chức năng **Reset process values** đặt lại các giá trị vận hành của mô phỏng; không xóa thiết bị, sơ đồ, đường ống hay cấu hình ánh xạ tag PLC. Trạng thái điều khiển vẫn do các lệnh PLC quyết định.

## 2. Nguyên tắc trao đổi dữ liệu với PLC

Ứng dụng hỗ trợ trao đổi dữ liệu hai chiều. Chiều dữ liệu được quy định theo từng tag trong phần **PLC TAG MAPPING** của thiết bị:

| Direction | Chiều dữ liệu | Ý nghĩa |
|---|---|---|
| `READ` | PLC → Web | Gateway đọc lệnh điều khiển hoặc giá trị đặt từ PLC để mô phỏng thiết bị. |
| `WRITE` | Web → PLC | Gateway ghi giá trị phản hồi do mô phỏng tạo ra về PLC. |

**Nguyên tắc quan trọng:**

- PLC là nguồn phát lệnh điều khiển thiết bị. Giao diện web không cung cấp quyền Start/Stop thủ công để thay thế lệnh PLC.
- Các tag `READ` chỉ được đọc; ứng dụng không ghi ngược các lệnh này về PLC.
- Các tag `WRITE` chỉ dùng để gửi giá trị phản hồi mô phỏng về PLC.
- Hướng của từng tín hiệu được định nghĩa sẵn theo loại thiết bị, không phải tùy ý đổi trong giao diện.
- Cần nhập đúng địa chỉ DB, kiểu dữ liệu và cấu hình tương ứng trong TIA Portal trước khi kết nối.

### 2.1. Quy tắc điều khiển theo thiết bị

**Bơm**

- `Start Command` và `Stop Command`: BOOL, PLC → Web.
- `Pump CV`: REAL, PLC → Web, dải 0–100%, là giá trị điều khiển công suất/tốc độ bơm từ PID.
- Khi đồng thời có lệnh Start và Stop, Stop được ưu tiên.
- Lưu lượng mô phỏng phụ thuộc Pump CV, lưu lượng cực đại và tuyến ống hợp lệ.
- `Running Feedback`, `Fault Feedback`, `Flow Rate Feedback` và `Actual Speed RPM Feedback`: Web → PLC.

**Van**

- `Open Command` và `Close Command`: BOOL, PLC → Web.
- Khi đồng thời có lệnh đóng và mở, lệnh đóng được ưu tiên.
- Vị trí van thay đổi theo `Valve Travel Time`.
- `Valve Open Feedback` chỉ bật khi van mở hoàn toàn; `Valve Close Feedback` chỉ bật khi van đóng hoàn toàn. Trong lúc di chuyển, cả hai phản hồi đều tắt.

**Bồn đệm và bồn nguyên liệu**

- Bồn đệm mới tạo có thể tích ban đầu bằng 0; dung tích là thông số cấu hình tại thiết bị.
- `Level Setpoint` và `Target Volume` là các giá trị PLC → Web. Giá trị đặt mức không tự dừng bơm; PLC phải phát lệnh Stop khi cần dừng.
- Các phản hồi thể tích, mức, nhiệt độ và trạng thái bồn rỗng được gửi Web → PLC.
- Bồn nguyên liệu được mô hình hóa luôn đầy và không có PLC tag riêng.
- Tuyến chuyển chất lỏng được mô phỏng theo kết nối từ **Ingredient Tank → Pump → Buffer Tank**; có thể bố trí van trên tuyến. Bồn đệm không được dùng làm nguồn cấp cho một bồn đệm khác.

**Bồn khuấy**

- PLC gửi lệnh Start/Stop, tốc độ đặt và thời gian khuấy.
- Thời gian khuấy sử dụng kiểu `TIME`.
- Ứng dụng gửi phản hồi trạng thái chạy, tốc độ thực tế, thể tích, mức và trạng thái bồn rỗng về PLC.

**Bộ gia nhiệt và bộ làm mát**

- Gia nhiệt bật khi `Heating Command` hoặc `Preheating Command` được bật; `Heating Stop Command` có ưu tiên dừng.
- Làm mát bật khi `Cooling Command` hoặc `Precooling Command` được bật; `Cooling Stop Command` có ưu tiên dừng.
- `Temperature Command` là giá trị REAL từ PLC, biểu diễn đầu ra PID trong khoảng 0–100%.
- Tốc độ thay đổi nhiệt độ phụ thuộc vào tốc độ gia nhiệt/làm mát tối đa của thiết bị và phần trăm PID.
- `Outlet Temperature Feedback` và `Fault Feedback` được gửi từ mô phỏng về PLC.

## 3. Cài đặt môi trường

### Yêu cầu

- Windows hoặc hệ điều hành có thể chạy Node.js.
- Node.js phiên bản LTS.
- npm (được cài kèm Node.js).
- TIA Portal và PLC Siemens S7-1500 hoặc môi trường mô phỏng PLC tương thích nếu muốn kiểm tra kết nối.
- Máy tính chạy ứng dụng và PLC có kết nối mạng phù hợp khi giao tiếp PLC thật.

### Cài đặt thư viện

Mở Terminal/PowerShell tại thư mục chứa `package.json`, sau đó chạy:

```bash
npm install
```

### Cấu hình Gateway

Sao chép tệp `.env.example` thành `.env`:

```env
PLC_HOST=192.168.0.1
PLC_PORT=102
PLC_RACK=0
PLC_SLOT=1
GATEWAY_PORT=3001
GATEWAY_HOST=127.0.0.1
```

Thay `PLC_HOST` bằng địa chỉ IP thực tế của PLC. Các thông số Port, Rack và Slot phải phù hợp với cấu hình CPU và mạng PLC của bạn.

Mặc định Gateway chỉ lắng nghe tại `127.0.0.1` (localhost). Nếu thay đổi địa chỉ bind, cần thiết lập bảo mật mạng phù hợp; không công khai Gateway ra Internet hoặc mạng không tin cậy.

## 4. Chạy ứng dụng

### Cách 1: Chạy cả giao diện và Gateway

```bash
npm run dev:full
```

Lệnh này khởi chạy đồng thời:

- Vite development server cho giao diện web.
- Node.js Express server cho PLC Gateway.

Mở địa chỉ Vite hiển thị trong Terminal, thông thường là:

```text
http://localhost:5173
```

### Cách 2: Chạy riêng từng thành phần

Mở hai cửa sổ Terminal tại thư mục project.

Terminal thứ nhất:

```bash
npm run server
```

Terminal thứ hai:

```bash
npm run dev
```

Sau đó truy cập địa chỉ Vite được hiển thị.

### Build bản giao diện

```bash
npm run build
```

Lệnh này chạy kiểm tra TypeScript và build giao diện bằng Vite. Gateway Node.js vẫn cần được chạy riêng khi sử dụng chức năng kết nối PLC.

## 5. Các bước sử dụng và kết nối PLC

1. Khởi chạy ứng dụng bằng `npm run dev:full`.
2. Kéo các thiết bị cần dùng từ Equipment Library vào vùng thiết kế.
3. Nối các thiết bị bằng đường ống để tạo sơ đồ công nghệ.
4. Chọn từng thiết bị và mở phần thuộc tính để cấu hình thông số mô phỏng.
5. Trong mục **PLC TAG MAPPING**, nhập địa chỉ DB cho các tag cần trao đổi. Kiểm tra kiểu dữ liệu và chiều dữ liệu của từng tag.
6. Nhấn **Deploy PLC Tags** để gửi danh sách tag đã cấu hình đến Gateway.
7. Mở bảng **PLC GATEWAY**, nhập IP/Host của PLC và nhấn **Connect PLC**.
8. Khi kết nối thành công, Gateway tự đọc các tag `READ` và gửi các giá trị phản hồi `WRITE` theo chu kỳ mô phỏng.
9. Theo dõi trạng thái kết nối, số tag đã Deploy, thời điểm đọc PLC gần nhất và thông báo lỗi trong bảng PLC Gateway.

Sau khi mở một project JSON đã lưu hoặc khởi động lại Gateway, cần thực hiện **Deploy PLC Tags** lại. Danh sách tag đã Deploy hiện được lưu trong bộ nhớ Gateway, không phải dữ liệu lưu bền qua lần khởi động.

## 6. Cấu hình địa chỉ PLC

Các định dạng địa chỉ được Gateway hỗ trợ:

| Kiểu dữ liệu | Định dạng địa chỉ ví dụ |
|---|---|
| BOOL | `DB1,X0.0` |
| REAL | `DB1,REAL4` |
| INT | `DB1,INT8` |
| DINT | `DB1,DINT12` |
| TIME | Dùng vùng địa chỉ DINT, ví dụ `DB1,DINT16` |

Quy tắc kiểm tra:

- BOOL phải dùng vùng bit `Xbyte.bit`, trong đó bit từ 0 đến 7.
- REAL phải dùng `REALbyte`.
- INT phải dùng `INTbyte`.
- DINT và TIME phải dùng `DINTbyte`.
- TIME được trao đổi qua vùng DINT theo đơn vị mili giây ở phía PLC; Gateway chuyển đổi sang giây cho mô hình mô phỏng.
- Địa chỉ phải thuộc DB có số lớn hơn hoặc bằng 1.
- Không dùng chung một vùng địa chỉ cho các biến không tương thích kiểu dữ liệu.

### Ví dụ ánh xạ tag cho bơm

| Tag | Địa chỉ ví dụ | Kiểu | Chiều |
|---|---|---|---|
| Start Command | `DB1,X0.0` | BOOL | PLC → Web |
| Stop Command | `DB1,X0.1` | BOOL | PLC → Web |
| Pump CV | `DB1,REAL4` | REAL | PLC → Web |
| Running Feedback | `DB1,X0.4` | BOOL | Web → PLC |
| Flow Rate Feedback | `DB1,REAL8` | REAL | Web → PLC |

Đây chỉ là ví dụ về offset. Hãy tự thiết kế DB trong TIA Portal và bảo đảm các biến không chồng lấn địa chỉ. Nếu sử dụng địa chỉ DB tuyệt đối với S7-1500, cần cấu hình quyền truy cập CPU/DB phù hợp với phương thức giao tiếp (thường cần DB không tối ưu hóa cho truy cập theo offset tuyệt đối). Chỉ bật quyền truy cập cần thiết theo chính sách bảo mật của hệ thống.

## 7. API của PLC Gateway

Gateway mặc định chạy tại `http://127.0.0.1:3001`.

| Phương thức | Endpoint | Mục đích |
|---|---|---|
| GET | `/api/health` | Kiểm tra Gateway đang hoạt động. |
| GET | `/api/plc/status` | Xem trạng thái kết nối và thông tin đọc PLC. |
| GET | `/api/plc/tag-map` | Xem danh sách tag đã Deploy và chiều dữ liệu. |
| GET | `/api/plc/deployed-tags` | Xem các tag thiết bị đã Deploy. |
| POST | `/api/plc/deploy` | Deploy danh sách tag của thiết bị. |
| POST | `/api/plc/connect` | Kết nối PLC theo IP/Host. |
| POST | `/api/plc/disconnect` | Ngắt kết nối PLC. |
| POST | `/api/plc/batch/read` | Đọc nhóm tag PLC → Web. |
| POST | `/api/plc/batch/write` | Ghi nhóm tag phản hồi Web → PLC. |
| POST | `/api/plc/device/read` | Đọc tag PLC → Web của một thiết bị. |
| POST | `/api/plc/device/write` | Ghi tag phản hồi Web → PLC của một thiết bị. |

Gateway kiểm tra định dạng địa chỉ, kiểu dữ liệu, chiều truy cập và trạng thái Deploy trước khi đọc/ghi. Mỗi project hỗ trợ tối đa 200 thiết bị, 150 tag trên mỗi thiết bị và 500 tag được Deploy; các nhóm đọc/ghi được chia thành từng lô tối đa 150 tag.

## 8. Cấu trúc thư mục

```text
ISA_Project/
├── src/
│   ├── components/
│   │   └── PLCPanel.tsx       # Bảng trạng thái và kết nối PLC
│   ├── App.tsx                # Giao diện chính, sơ đồ và mô phỏng
│   ├── DeviceNode.tsx         # Hiển thị node thiết bị
│   ├── catalog.ts             # Thư viện thiết bị và mẫu PLC tag
│   ├── types.ts               # Kiểu dữ liệu TypeScript
│   ├── main.tsx               # Điểm khởi chạy React
│   └── styles.css             # Giao diện ứng dụng
├── server/
│   └── index.js               # Node.js S7 Gateway
├── .env.example               # Mẫu cấu hình kết nối PLC
├── index.html
├── package.json
├── tsconfig.json
└── vite.config.ts
```

## 9. Lưu ý an toàn và giới hạn

- Đây là phần mềm mô phỏng. Các giá trị Running, Flow Rate, RPM, mức chất lỏng và nhiệt độ phản hồi được tính toán trong ứng dụng, không chứng minh thiết bị thật đang chạy đúng trạng thái.
- Không sử dụng giao diện mô phỏng làm hệ thống điều khiển an toàn hoặc làm căn cứ duy nhất để vận hành máy móc thật.
- PLC và hệ thống phần cứng phải tự thực hiện permissive, interlock, Emergency Stop, bảo vệ quá tải và giới hạn công nghệ.
- Kiểm tra kỹ địa chỉ DB, kiểu dữ liệu, vùng nhớ và chiều đọc/ghi trước khi kết nối.
- Nên thử nghiệm bằng PLCSIM hoặc DB thử nghiệm an toàn và quan sát bằng Watch Table trong TIA Portal trước khi kết nối hệ thống thật.
- Gateway không có cơ chế xác thực người dùng trong cấu hình hiện tại. Không mở cổng Gateway ra mạng không tin cậy nếu chưa bổ sung xác thực, phân quyền, mã hóa và các biện pháp bảo vệ mạng.
- Sau khi Gateway khởi động lại, phải mở project và Deploy PLC Tags lại.

## 10. Công nghệ sử dụng

- **React 18 + TypeScript:** xây dựng giao diện và xử lý logic phía trình duyệt.
- **Vite:** chạy máy chủ phát triển và build giao diện.
- **React Flow:** tạo sơ đồ thiết bị và kết nối đường ống.
- **Lucide React:** biểu tượng giao diện.
- **Node.js + Express:** xây dựng PLC Gateway và REST API.
- **nodes7:** giao tiếp với PLC Siemens qua S7 TCP.
- **dotenv:** đọc cấu hình từ tệp `.env`.
- **concurrently:** chạy giao diện và Gateway cùng lúc trong môi trường phát triển.
