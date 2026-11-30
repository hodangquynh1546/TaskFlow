import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';

import { ApiError } from '../../../core/http/api-error';
import { Task } from '../../../shared/models/task.models';
import { UI_TEST_PROVIDERS, aTask } from '../test-support';
import { TaskFormComponent } from './task-form.component';

function setup(inputs: { task?: Task | null; saving?: boolean; suggest?: ((prefix: string) => unknown) | null } = {}) {
  TestBed.configureTestingModule({ providers: UI_TEST_PROVIDERS });
  const fixture = TestBed.createComponent(TaskFormComponent);
  fixture.componentRef.setInput('submitLabel', 'Tạo công việc');
  for (const [k, v] of Object.entries(inputs)) {
    fixture.componentRef.setInput(k, v);
  }
  fixture.detectChanges();
  const component = fixture.componentInstance;
  const el = fixture.nativeElement as HTMLElement;
  const saved = vi.fn();
  const cancelled = vi.fn();
  component.save.subscribe(saved);
  component.cancelled.subscribe(cancelled);

  const form = component['form'];
  const submit = () => {
    el.querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit'));
    fixture.detectChanges();
  };
  const set = (patch: Record<string, unknown>) => {
    form.patchValue(patch);
    fixture.detectChanges();
  };
  return { fixture, component, el, form, saved, cancelled, submit, set, text: () => el.textContent ?? '' };
}

describe('TaskFormComponent', () => {
  it('starts a new task with Todo and Medium and everything else empty', () => {
    const { form } = setup();

    expect(form.getRawValue()).toEqual({
      title: '', description: '', priority: 'Medium', status: 'Todo', startDate: null, startTime: '', durationChoice: 'none', customMinutes: null,
      repeat: 'none', repeatEvery: 1, repeatDays: 0, repeatUntil: null,
    });
  });

  it('labels the primary button as the page asks', () => {
    const { el } = setup();

    expect(el.querySelector('button[type="submit"]')!.textContent).toContain('Tạo công việc');
  });

  it('offers all three priorities as radio buttons with Vietnamese labels, Medium selected', () => {
    const { el } = setup();
    const labels = [...el.querySelectorAll('label[nz-radio]')].map((l) => l.textContent!.trim());

    expect(labels).toEqual(['Thấp', 'Trung bình', 'Cao']);
    expect(el.querySelector('label[nz-radio].ant-radio-wrapper-checked')!.textContent).toContain('Trung bình');
  });

  it('has no due date to fill in: it follows the start day and time', () => {
    const { el } = setup();

    expect(el.querySelector('#dueDate')).toBeNull();
    expect(el.textContent).not.toContain('Hạn hoàn thành');
  });

  describe('the Enter key', () => {
    const press = (target: Element) => {
      const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
      target.dispatchEvent(event);
      return event;
    };

    it('in a date picker only accepts the typed date; it never submits the form (which would drop the date)', () => {
      const { el } = setup();

      expect(press(el.querySelector('#startDate')!).defaultPrevented).toBe(true);
    });

    it('in the title still submits the form as usual', () => {
      const { el } = setup();

      expect(press(el.querySelector('#title')!).defaultPrevented).toBe(false);
    });

    it('in the description still adds a new line', () => {
      const { el } = setup();

      expect(press(el.querySelector('#description')!).defaultPrevented).toBe(false);
    });
  });

  describe('validation', () => {
    it('requires a title and does not emit without one', () => {
      const { submit, saved, text } = setup();

      submit();

      expect(text()).toContain('Vui lòng nhập tiêu đề.');
      expect(saved).not.toHaveBeenCalled();
    });

    it('treats a whitespace-only title as missing', () => {
      const { submit, set, saved, text } = setup();
      set({ title: '    ' });

      submit();

      expect(text()).toContain('Vui lòng nhập tiêu đề.');
      expect(saved).not.toHaveBeenCalled();
    });

    it('allows a 200 character title and rejects 201', () => {
      const { submit, set, saved, text } = setup();

      set({ title: 'a'.repeat(201) });
      submit();
      expect(text()).toContain('Tiêu đề tối đa 200 ký tự.');
      expect(saved).not.toHaveBeenCalled();

      set({ title: 'a'.repeat(200) });
      submit();
      expect(saved).toHaveBeenCalledTimes(1);
    });

    it('allows a 5000 character description and rejects 5001', () => {
      const { submit, set, saved, text } = setup();
      set({ title: 'Việc' });

      set({ description: 'd'.repeat(5001) });
      submit();
      expect(text()).toContain('Mô tả tối đa 5000 ký tự.');
      expect(saved).not.toHaveBeenCalled();

      set({ description: 'd'.repeat(5000) });
      submit();
      expect(saved).toHaveBeenCalledTimes(1);
    });
  });

  describe('submitting', () => {
    it('emits a trimmed, UTC-based payload, with no due date for the server to derive', () => {
      const { submit, set, saved } = setup();
      set({ title: '  Họp nhóm  ', description: '  chuẩn bị slide  ', priority: 'High', status: 'InProgress', startDate: new Date(2026, 10, 18), startTime: '14:00', durationChoice: '60' });

      submit();

      expect(saved).toHaveBeenCalledWith({
        title: 'Họp nhóm',
        description: 'chuẩn bị slide',
        priority: 'High',
        status: 'InProgress',
        startDate: new Date(2026, 10, 18, 14, 0, 0, 0).toISOString(),
        dueDate: null,
        durationMinutes: 60,
        recurrence: null,
      });
    });

    it('a blank description becomes null so editing can clear it', () => {
      const { submit, set, saved } = setup();
      set({ title: 'Việc', description: '   ' });

      submit();

      expect(saved.mock.calls[0][0].description).toBeNull();
    });

    it('shows the button as busy while saving', () => {
      const { el } = setup({ saving: true });

      expect(el.querySelector('button[type="submit"]')!.classList.contains('ant-btn-loading')).toBe(true);
    });

    it('cancel emits and never saves', () => {
      const { el, cancelled, saved } = setup();

      [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent!.trim() === 'Hủy')!.click();

      expect(cancelled).toHaveBeenCalledTimes(1);
      expect(saved).not.toHaveBeenCalled();
    });
  });

  describe('editing an existing task', () => {
    it('saving a task that has a due date but no start keeps that due date', () => {
      const due = new Date(2026, 10, 20, 17, 30).toISOString();
      const { submit, saved } = setup({ task: aTask({ startDate: null, dueDate: due }) });

      submit();

      expect(saved.mock.calls[0][0].dueDate).toBe(due);
    });

    it('fills every field from the task', () => {
      const { form } = setup({ task: aTask({ title: 'Cũ', description: null, status: 'InProgress', priority: 'High', startDate: '2026-11-18T00:00:00Z', dueDate: '2026-11-20T10:00:00Z' }) });

      expect(form.getRawValue()).toMatchObject({ title: 'Cũ', description: '', status: 'InProgress', priority: 'High' });
    });

    it('reloads the form when a different task arrives', () => {
      const { fixture, form } = setup({ task: aTask({ title: 'Một' }) });

      fixture.componentRef.setInput('task', aTask({ id: 't2', title: 'Hai' }));
      fixture.detectChanges();

      expect(form.getRawValue().title).toBe('Hai');
    });

    it('does not overwrite what the user is typing when the page re-renders', () => {
      const { fixture, form, set } = setup({ task: aTask({ title: 'Gốc' }) });

      set({ title: 'Đang gõ dở' });
      fixture.detectChanges();

      expect(form.getRawValue().title).toBe('Đang gõ dở');
    });
  });

  describe('server errors', () => {
    it('puts a field message on its field and clears it when that field is edited', () => {
      const { component, fixture, set, text } = setup();
      set({ title: 'Việc' });

      component.showServerError(new ApiError(400, 'x', { title: ['Tiêu đề không được để trống.'] }));
      fixture.detectChanges();
      expect(text()).toContain('Tiêu đề không được để trống.');

      set({ title: 'Việc khác' });
      expect(text()).not.toContain('Tiêu đề không được để trống.');
    });

    it('a start-date message from the server appears under the start date', () => {
      const { component, fixture, el } = setup();

      component.showServerError(new ApiError(400, 'x', { startDate: ['Ngày bắt đầu không được sau hạn hoàn thành.'] }));
      fixture.detectChanges();

      expect(el.querySelector('nz-form-control:has(#startDate)')!.textContent).toContain('Ngày bắt đầu không được sau hạn hoàn thành.');
    });

    it('a failure with no field shows its message above the buttons', () => {
      const { component, fixture, el } = setup();

      component.showServerError(new ApiError(500, 'Có lỗi từ máy chủ. Thử lại sau ít phút.'));
      fixture.detectChanges();

      expect(el.querySelector('[role="alert"]')!.textContent).toContain('Có lỗi từ máy chủ');
    });

    it('a field the form does not have is shown above the buttons instead of being lost', () => {
      const { component, fixture, el } = setup();

      component.showServerError(new ApiError(400, 'x', { body: ['Nội dung yêu cầu không hợp lệ.'] }));
      fixture.detectChanges();

      expect(el.querySelector('[role="alert"]')!.textContent).toContain('Nội dung yêu cầu không hợp lệ.');
    });
  });

  describe('time and duration', () => {
    const optionLabels = (el: HTMLElement) => [...el.querySelectorAll('nz-radio-group.durations label[nz-radio-button]')].map((l) => l.textContent!.trim());

    it('has a start time box, a native time input that needs no confirm step', () => {
      const { el } = setup();
      const time = el.querySelector<HTMLInputElement>('#startTime')!;

      expect(time.type).toBe('time');
      expect(el.querySelector('label[for="startTime"]')!.textContent).toContain('Giờ bắt đầu');
    });

    it('offers the quick lengths: none, 15 and 30 minutes, 1 to 4 hours, and other', () => {
      expect(optionLabels(setup().el)).toEqual(['Không đặt', '15 phút', '30 phút', '1 giờ', '2 giờ', '3 giờ', '4 giờ', 'Khác']);
    });

    it('starts with no duration chosen', () => {
      expect(setup().el.querySelector('label[nz-radio-button].ant-radio-button-wrapper-checked')!.textContent).toContain('Không đặt');
    });

    it('shows the minutes box only for "Khác"', () => {
      const { el, set, fixture } = setup();
      expect(el.querySelector('#customMinutes')).toBeNull();

      set({ durationChoice: 'custom' });
      fixture.detectChanges();
      expect(el.querySelector('#customMinutes')).not.toBeNull();

      set({ durationChoice: '30' });
      fixture.detectChanges();
      expect(el.querySelector('#customMinutes')).toBeNull();
    });

    it('says when the block ends once it knows the start and the length', () => {
      const { el, set, fixture } = setup();
      expect(el.textContent).not.toContain('Kết thúc và đến hạn lúc');

      set({ startDate: new Date(2026, 10, 12), startTime: '09:00', durationChoice: '90' === '90' ? 'custom' : 'none', customMinutes: 90 });
      fixture.detectChanges();

      expect(el.textContent).toContain('Kết thúc và đến hạn lúc 10:30');
    });

    it('shows the end for a quick choice too, and nothing without a start time or a length', () => {
      const { el, set, fixture } = setup();

      set({ startDate: new Date(2026, 10, 12), startTime: '14:15', durationChoice: '15' });
      fixture.detectChanges();
      expect(el.textContent).toContain('Kết thúc và đến hạn lúc 14:30');

      set({ durationChoice: 'none' });
      fixture.detectChanges();
      expect(el.textContent).not.toContain('Kết thúc và đến hạn lúc');
    });

    it('refuses a block that runs past midnight and says so under the length', () => {
      const { submit, set, saved, text } = setup();
      set({ title: 'Việc', startDate: new Date(2026, 10, 12), startTime: '22:30', durationChoice: '120' });

      submit();

      expect(text()).toContain('Việc phải kết thúc trong cùng ngày (không quá 24:00).');
      expect(saved).not.toHaveBeenCalled();
    });

    it('allows a block that ends exactly at midnight', () => {
      const { submit, set, saved } = setup();
      set({ title: 'Việc', startDate: new Date(2026, 10, 12), startTime: '22:00', durationChoice: '120' });

      submit();

      expect(saved).toHaveBeenCalledTimes(1);
    });

    it('rejects a time that is not HH:mm, naming the format', () => {
      const { submit, set, saved, text } = setup();
      set({ title: 'Việc', startDate: new Date(2026, 10, 12), startTime: '99:99' });

      submit();

      expect(text()).toContain('Nhập giờ dạng HH:mm, ví dụ 09:30.');
      expect(saved).not.toHaveBeenCalled();
    });

    it('a time without a day is explained under the day', () => {
      const { submit, set, saved, text } = setup();
      set({ title: 'Việc', startTime: '09:00' });

      submit();

      expect(text()).toContain('Chọn ngày bắt đầu cho giờ đã nhập.');
      expect(saved).not.toHaveBeenCalled();
    });

    it('a custom length must be 1 to 1440 whole minutes', () => {
      const { submit, set, saved, text, fixture } = setup();
      set({ title: 'Việc', durationChoice: 'custom', customMinutes: 0 });
      fixture.detectChanges();

      submit();
      expect(text()).toContain('Thời lượng từ 1 đến 1440 phút.');
      expect(saved).not.toHaveBeenCalled();

      set({ customMinutes: 45 });
      submit();
      expect(saved.mock.calls[0][0].durationMinutes).toBe(45);
    });

    it('a duration needs no start time: it can be an estimate', () => {
      const { submit, set, saved } = setup();
      set({ title: 'Ước lượng', durationChoice: '30' });

      submit();

      expect(saved.mock.calls[0][0]).toMatchObject({ startDate: null, durationMinutes: 30 });
    });

    it('emits the chosen start moment with minutes precision', () => {
      const { submit, set, saved } = setup();
      set({ title: 'Họp', startDate: new Date(2026, 10, 12), startTime: '09:45', durationChoice: '30' });

      submit();

      expect(saved.mock.calls[0][0].startDate).toBe(new Date(2026, 10, 12, 9, 45).toISOString());
    });

    it.each([[15], [60], [240]])('editing a %i minute task selects that quick choice and saves it unchanged', (minutes) => {
      const start = new Date(2026, 10, 12, 9, 0).toISOString();
      const { el, submit, saved } = setup({ task: aTask({ startDate: start, durationMinutes: minutes }) });

      expect(el.querySelector('label[nz-radio-button].ant-radio-button-wrapper-checked')!.textContent).toBeTruthy();
      submit();

      expect(saved.mock.calls[0][0]).toMatchObject({ startDate: start, durationMinutes: minutes });
    });

    it('editing a 45 minute task, which has no quick choice, opens "Khác" with 45', () => {
      const { el, form } = setup({ task: aTask({ startDate: new Date(2026, 10, 12, 9, 0).toISOString(), durationMinutes: 45 }) });

      expect(form.getRawValue()).toMatchObject({ durationChoice: 'custom', customMinutes: 45, startTime: '09:00' });
      expect(el.querySelector('label[nz-radio-button].ant-radio-button-wrapper-checked')!.textContent).toContain('Khác');
    });

    it('opens pre-set to a free slot picked on the day calendar, for a new task only', () => {
      const { form, fixture } = setup();

      fixture.componentRef.setInput('prefill', { date: '2026-11-12', time: '14:30' });
      fixture.detectChanges();

      expect(form.getRawValue().startDate).toEqual(new Date(2026, 10, 12));
      expect(form.getRawValue().startTime).toBe('14:30');
    });

    it('ignores a prefill with a malformed date and never overrides the task being edited', () => {
      const bad = setup();
      bad.fixture.componentRef.setInput('prefill', { date: 'tomorrow', time: '14:30' });
      bad.fixture.detectChanges();
      expect(bad.form.getRawValue().startDate).toBeNull();
      expect(bad.form.getRawValue().startTime).toBe('');
      TestBed.resetTestingModule();

      const edit = setup({ task: aTask({ startDate: new Date(2026, 10, 1, 8, 0).toISOString() }) });
      edit.fixture.componentRef.setInput('prefill', { date: '2026-11-12', time: '14:30' });
      edit.fixture.detectChanges();
      expect(edit.form.getRawValue().startTime).toBe('08:00');
    });
  });

  describe('title suggestions', () => {
    const type = (set: (patch: Record<string, unknown>) => void, form: { controls: { title: { markAsDirty(): void } } }, text: string) => {
      form.controls.title.markAsDirty();
      set({ title: text });
    };

    it('offers earlier titles that start with what was typed, after a short pause', async () => {
      const lookup = vi.fn().mockReturnValue(of(['đã dạy', 'động', 'đen']));
      const { component, form, set } = setup({ suggest: lookup });

      type(set, form, 'đ');
      expect(lookup).not.toHaveBeenCalled(); // not on every keystroke
      await vi.waitFor(() => expect(component['suggestions']()).toEqual(['đã dạy', 'động', 'đen']));

      expect(lookup).toHaveBeenCalledWith('đ');
    });

    it('narrows as the user keeps typing, asking only once for a burst of keystrokes', async () => {
      const lookup = vi.fn().mockImplementation((prefix: string) => of(['đã dạy', 'động', 'đen'].filter((t) => t.startsWith(prefix))));
      const { component, form, set } = setup({ suggest: lookup });

      type(set, form, 'đ');
      type(set, form, 'đã');
      await vi.waitFor(() => expect(component['suggestions']()).toEqual(['đã dạy']));

      expect(lookup).toHaveBeenCalledTimes(1);
      expect(lookup).toHaveBeenCalledWith('đã');
    });

    it('does not offer the title that is already fully typed', async () => {
      const { component, form, set } = setup({ suggest: () => of(['đã dạy', 'đã dạy học']) });

      type(set, form, 'Đã dạy');
      await vi.waitFor(() => expect(component['suggestions']()).toEqual(['đã dạy học']));
    });

    it('offers nothing for empty text and nothing when the lookup fails', async () => {
      const failing = setup({ suggest: () => throwError(() => new ApiError(500, 'x')) });
      type(failing.set, failing.form, 'abc');
      await new Promise((r) => setTimeout(r, 300));
      expect(failing.component['suggestions']()).toEqual([]);

      TestBed.resetTestingModule();
      const lookup = vi.fn().mockReturnValue(of(['x']));
      const blank = setup({ suggest: lookup });
      type(blank.set, blank.form, '   ');
      await new Promise((r) => setTimeout(r, 300));
      expect(lookup).not.toHaveBeenCalled();
    });

    it('loading a task into the form does not go looking for suggestions; only typing does', async () => {
      const lookup = vi.fn().mockReturnValue(of([]));
      setup({ task: aTask({ title: 'Việc có sẵn' }), suggest: lookup });

      await new Promise((r) => setTimeout(r, 300));

      expect(lookup).not.toHaveBeenCalled();
    });

    it('without a lookup the title box is a plain box', async () => {
      const { component, form, set } = setup();

      type(set, form, 'abc');
      await new Promise((r) => setTimeout(r, 300));

      expect(component['suggestions']()).toEqual([]);
    });
  });

  describe('repeating', () => {
    it('starts as "does not repeat" with none of the repeat options showing', () => {
      const { el } = setup();

      expect(el.querySelector('nz-select.repeat-kind')).not.toBeNull();
      expect(el.querySelector('.repeat-every')).toBeNull();
      expect(el.querySelector('.weekdays')).toBeNull();
    });

    it('choosing a repeat shows how often, and weekly also shows the seven weekdays and an end day', () => {
      const { el, set } = setup();

      set({ repeat: 'Daily' });
      expect(el.querySelector('.repeat-every')!.textContent).toContain('Mỗi');
      expect(el.querySelector('.repeat-every')!.textContent).toContain('ngày');
      expect(el.querySelector('.weekdays')).toBeNull();
      expect(el.querySelector('#repeatUntil')).not.toBeNull();

      set({ repeat: 'Weekly' });
      expect([...el.querySelectorAll('.weekday')].map((b) => b.textContent!.trim())).toHaveLength(7);
      expect(el.querySelector('.repeat-every')!.textContent).toContain('tuần');
    });

    it('tells the user that the next repeats are created on save, only once a repeat is chosen', () => {
      const { el, set } = setup();
      expect(el.textContent).not.toContain('tạo sẵn');

      set({ repeat: 'Daily' });

      expect(el.textContent).toContain('các lần lặp tiếp theo được tạo sẵn: đến hết ngày kết thúc');
    });

    it('weekday chips toggle their bit of the mask and say whether they are on', () => {
      const { el, set, form, fixture } = setup();
      set({ repeat: 'Weekly' });
      const chips = () => [...el.querySelectorAll<HTMLButtonElement>('.weekday')];

      chips()[0].click(); // Monday
      chips()[2].click(); // Wednesday
      fixture.detectChanges();
      expect(form.getRawValue().repeatDays).toBe(1 | 4);
      expect(chips().map((c) => c.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'true', 'false', 'false', 'false', 'false']);

      chips()[0].click();
      fixture.detectChanges();
      expect(form.getRawValue().repeatDays).toBe(4);
    });

    it('will not save a repeat without a start day, and says what to do', () => {
      const { submit, set, saved, text } = setup();
      set({ title: 'Việc', repeat: 'Daily' });

      submit();

      expect(saved).not.toHaveBeenCalled();
      expect(text()).toContain('Chọn ngày bắt đầu để việc này lặp lại.');
    });

    it('will not save an interval outside 1 to 99', () => {
      const { submit, set, saved, text } = setup();
      set({ title: 'Việc', startDate: new Date(2026, 10, 16), repeat: 'Daily', repeatEvery: 0 });

      submit();

      expect(saved).not.toHaveBeenCalled();
      expect(text()).toContain('Khoảng lặp phải từ 1 đến 99.');
    });

    it('saves a valid repeat in the payload', () => {
      const { submit, set, saved } = setup();
      set({ title: 'Tập', startDate: new Date(2026, 10, 16), startTime: '07:00', repeat: 'Weekly', repeatEvery: 1, repeatDays: 1 | 4 });

      submit();

      expect(saved.mock.calls[0][0].recurrence).toMatchObject({ frequency: 'Weekly', interval: 1, weekdays: 5, until: null });
    });

    it('opens an existing repeating task with its repeat filled in', () => {
      const { form, el } = setup({ task: aTask({ startDate: new Date(2026, 10, 16, 9, 0).toISOString(), recurrence: { frequency: 'Monthly', interval: 3, weekdays: 0, until: null, utcOffsetMinutes: 420 } }) });

      expect(form.getRawValue()).toMatchObject({ repeat: 'Monthly', repeatEvery: 3 });
      expect(el.querySelector('.repeat-every')!.textContent).toContain('tháng');
    });
  });
});
