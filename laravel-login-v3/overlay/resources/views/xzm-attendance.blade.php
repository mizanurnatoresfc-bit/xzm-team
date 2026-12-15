@extends('xzm-layout')
@section('content')
@include('xzm-header')
<a href="{{ route('dashboard') }}">← ড্যাশবোর্ড</a>
<h1>আজকের হাজিরা</h1>
<p>{{ $day }} · বাংলাদেশ সময়</p>
@if(session('notice'))
    <p class="scope" role="status">{{ session('notice') }}</p>
@endif
@foreach($errors->all() as $error)
    <p class="error" role="alert">{{ $error }}</p>
@endforeach
@forelse($rows as $row)
    <article class="panel">
        <strong>{{ $row->name }} · #{{ $row->employee }}</strong>
        <small>{{ $row->location }}</small>
        <p class="badge {{ $row->status }}">{{ ['pending'=>'যাচাই বাকি','approved'=>'অনুমোদিত','returned'=>'ফেরত এসেছে'][$row->status] ?? 'জমা হয়নি' }}</p>
        @if($row->reason)
            <p>ফেরতের কারণ · {{ $row->reason }}</p>
        @endif
        @if($personal && (!$row->status || $row->status === 'returned'))
            <form method="post" action="{{ route('attendance.submit') }}">
                @csrf
                <button>{{ $row->status ? 'আবার হাজিরা দিন' : 'আমি উপস্থিত' }}</button>
            </form>
        @elseif($u->role === 'manager' && $row->status === 'pending')
            <form method="post" action="{{ route('attendance.review', $row->id) }}">
                @csrf
                <button name="decision" value="approved">অনুমোদন করুন</button>
            </form>
            <details>
                <summary>ফেরত দিন</summary>
                <form method="post" action="{{ route('attendance.review', $row->id) }}">
                    @csrf
                    <label>ফেরতের কারণ<input required maxlength="300" name="reason"></label>
                    <button class="return" name="decision" value="returned">কারণসহ ফেরত দিন</button>
                </form>
            </details>
        @endif
    </article>
@empty
    <p class="panel">কোনো সক্রিয় স্টাফ বা রাইডার পাওয়া যায়নি।</p>
@endforelse
@if($rows->previousPageUrl()) <a href="{{ $rows->previousPageUrl() }}">আগের পাতা</a> @endif
@if($rows->nextPageUrl()) <a href="{{ $rows->nextPageUrl() }}">পরের পাতা</a> @endif
@endsection
